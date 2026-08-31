const cron = require('node-cron');
const store = require('./gameStore');
const { buildPollEmbed, buildPollComponents } = require('./pollView');

// Checks every 5 minutes for confirmed games whose reminder is due, per the
// Redis sorted set in gameStore. Nothing here is in-memory: on a restart the
// bot just resumes reading the same persistent queue, so a reminder that was
// due while the process was down still fires on the next tick. The tradeoff
// is precision — a reminder can land up to ~5 minutes after the exact
// 24-hour mark, which is fine for a session reminder.
const TICK_SCHEDULE = '*/5 * * * *';

function startScheduler(client) {
  cron.schedule(TICK_SCHEDULE, () => {
    tick(client).catch((err) => console.error('[scheduler] tick failed:', err));
  });
  console.log(`[scheduler] running on "${TICK_SCHEDULE}"`);
}

async function tick(client) {
  const nowUnix = Math.floor(Date.now() / 1000);
  const dueGameIds = await store.getDueReminders(nowUnix);

  for (const gameId of dueGameIds) {
    // Clear before sending: if a send fails partway through, we lose that
    // one reminder rather than retrying it every 5 minutes forever.
    await store.clearReminder(gameId);

    const game = await store.getGame(gameId);
    if (!game || game.status !== 'confirmed') continue;

    await sendReminder(client, game);
  }

  await expireStaleGames(client, nowUnix);
}

// Unconfirmed games whose candidate times have all passed get flipped to
// 'expired' instead of sitting there looking open to vote forever. No new
// Discord message is sent (this isn't a notification), but the original poll
// message is edited in place so it stops showing "Voting open" with live
// buttons once nobody's able to vote anymore.
async function expireStaleGames(client, nowUnix) {
  const dueGameIds = await store.getDueExpirations(nowUnix);

  for (const gameId of dueGameIds) {
    await store.clearExpiration(gameId);

    const game = await store.getGame(gameId);
    if (!game || game.status !== 'voting') continue;

    game.status = 'expired';
    await store.saveGame(game);

    if (!game.messageId) continue; // games created before messageId tracking existed

    try {
      const channel = await client.channels.fetch(game.channelId);
      const votes = await store.getVotes(gameId);
      await channel.messages.edit(game.messageId, {
        embeds: [buildPollEmbed(game, votes)],
        components: buildPollComponents(game),
      });
    } catch (err) {
      console.error(`[scheduler] could not update poll message for expired game ${game.id}:`, err.message);
    }
  }
}

async function sendReminder(client, game) {
  const option = game.options[game.confirmedOptionIndex];
  const mentions = game.includedUserIds.map((id) => `<@${id}>`).join(' ');

  try {
    const channel = await client.channels.fetch(game.channelId);
    await channel.send(
      `🐦‍⬛ A kenku swoops in with a reminder: **${game.title}** starts <t:${option.timestamp}:R> (<t:${option.timestamp}:F>)! ${mentions}`,
    );
  } catch (err) {
    console.error(`[scheduler] could not post reminder for game ${game.id} in channel ${game.channelId}:`, err.message);
  }
}

module.exports = { startScheduler };
