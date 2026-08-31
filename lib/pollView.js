const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const STATUS_TEXT = {
  voting: '🗳️ Voting open — cast your caw',
  confirmed: '✅ Confirmed — nest secured',
  cancelled: '❌ Cancelled — this one flew off',
  expired: '🕊️ Expired — the flock never landed on one',
};

const STATUS_COLOR = {
  voting: 0x5865f2,
  confirmed: 0x57f287,
  cancelled: 0xed4245,
  expired: 0x99aab5, // muted grey — distinct from cancelled's red, since nothing was actively stopped
};

function buildPollEmbed(game, votes) {
  const votersByOption = game.options.map(() => []);
  for (const [userId, optionIndexes] of Object.entries(votes)) {
    for (const optionIndex of optionIndexes) {
      if (votersByOption[optionIndex]) votersByOption[optionIndex].push(userId);
    }
  }

  const flock = game.includedUserIds.filter((id) => id !== game.organizerId);
  const votedIds = new Set(Object.keys(votes));
  const allVoted = game.includedUserIds.length > 0 && game.includedUserIds.every((id) => votedIds.has(id));

  const embed = new EmbedBuilder()
    .setColor(STATUS_COLOR[game.status])
    .setTitle(`🐦‍⬛ ${game.title}`)
    .setDescription(
      [
        STATUS_TEXT[game.status],
        `Organizer: <@${game.organizerId}>`,
        `Flock: ${flock.length ? flock.map((id) => `<@${id}>`).join(', ') : '(just the organizer, flying solo)'}`,
        ...(game.status === 'voting' && allVoted ? ['🐦‍⬛ The whole flock has voted — ready to confirm!'] : []),
      ].join('\n'),
    )
    .setFooter({ text: `Game ID: ${game.id.slice(0, 8)}` });

  game.options.forEach((option, i) => {
    const isWinner = game.status === 'confirmed' && game.confirmedOptionIndex === i;
    const voters = votersByOption[i];
    embed.addFields({
      name: `${isWinner ? '🏆 ' : ''}Option ${i + 1}`,
      // Discord renders <t:unix:FORMAT> in each viewer's own local time/locale,
      // so every player sees the correct time without us knowing their timezone.
      value: `<t:${option.timestamp}:F>  (<t:${option.timestamp}:R>)\n${voters.length} vote${voters.length === 1 ? '' : 's'}${voters.length ? `: ${voters.map((id) => `<@${id}>`).join(', ')}` : ''}`,
    });
  });

  return embed;
}

function buildPollComponents(game) {
  if (game.status !== 'voting') return [];

  const voteRow = new ActionRowBuilder().addComponents(
    game.options.map((_, i) =>
      new ButtonBuilder()
        .setCustomId(`cw:v:${game.id}:${i}`)
        .setLabel(`Caw: Option ${i + 1}`)
        .setStyle(ButtonStyle.Primary),
    ),
  );

  const confirmRow = new ActionRowBuilder().addComponents(
    game.options.map((_, i) =>
      new ButtonBuilder()
        .setCustomId(`cw:c:${game.id}:${i}`)
        .setLabel(`Lock In ${i + 1}`)
        .setStyle(ButtonStyle.Success),
    ),
  );

  const cancelRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cw:x:${game.id}`).setLabel('Call It Off').setStyle(ButtonStyle.Danger),
  );

  return [voteRow, confirmRow, cancelRow];
}

function buildGameListEmbed(games) {
  return new EmbedBuilder()
    .setColor(STATUS_COLOR.voting)
    .setTitle('🐦‍⬛ Your games')
    .setDescription(
      games
        .map((game) => `**${game.title}** — ${STATUS_TEXT[game.status]} — <t:${game.listTimestamp}:F> (<t:${game.listTimestamp}:R>)`)
        .join('\n'),
    );
}

module.exports = { buildPollEmbed, buildPollComponents, buildGameListEmbed };
