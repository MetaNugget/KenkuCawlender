const { SlashCommandBuilder } = require('discord.js');
const store = require('../../lib/gameStore');
const { buildPollEmbed, buildPollComponents, buildGameListEmbed } = require('../../lib/pollView');
const { resolveOffsetMinutes, parseCandidateTime, buildTimezoneChoices } = require('../../lib/timeParsing');

// v1 caps out at 6 players / 5 candidate times via fixed options — simplest
// thing that works with discord.js's native, type-checked option UI. A
// UserSelectMenu or modal could support arbitrary group sizes later.

async function executeStart(interaction) {
  const title = interaction.options.getString('title');
  const timezone = interaction.options.getString('timezone');

  const players = [1, 2, 3, 4, 5, 6].map((n) => interaction.options.getUser(`player${n}`)).filter(Boolean);
  const includedUserIds = [...new Set([interaction.user.id, ...players.map((u) => u.id)])];

  const rawTimes = [1, 2, 3, 4, 5].map((n) => interaction.options.getString(`time${n}`)).filter(Boolean);

  const options = [];
  const problems = [];

  const offsetMinutes = resolveOffsetMinutes(timezone);
  if (offsetMinutes === null) {
    problems.push(`timezone: "${timezone}" — not a recognized zone (try -04:00, Z, or start typing a city name)`);
  } else {
    rawTimes.forEach((raw, i) => {
      const date = parseCandidateTime(raw, offsetMinutes);
      if (!date) {
        problems.push(
          `time${i + 1}: "${raw}" — couldn't figure out a date/time from that (try "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00)`,
        );
        return;
      }
      if (date.getTime() <= Date.now()) {
        problems.push(`time${i + 1}: "${raw}" is in the past`);
        return;
      }
      options.push({ label: raw, timestamp: Math.floor(date.getTime() / 1000) });
    });
  }

  if (problems.length > 0) {
    await interaction.reply({
      content: `🐦‍⬛ Squawk — a few things are snagging this poll before it can take off:\n${problems.join('\n')}`,
      ephemeral: true,
    });
    return;
  }

  if (options.length < 2) {
    await interaction.reply({
      content: '🐦‍⬛ I need at least two candidate times in the nest before I can put anything to a vote.',
      ephemeral: true,
    });
    return;
  }

  const game = await store.createGame({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    organizerId: interaction.user.id,
    title,
    includedUserIds,
    options,
  });

  await interaction.reply({
    content: "🐦‍⬛ The poll's up — caw for every time that works for you!",
    embeds: [buildPollEmbed(game, {})],
    components: buildPollComponents(game),
  });

  // The poll itself already posted successfully by this point — a failure
  // here shouldn't surface as a top-level error reply on top of it, so it's
  // logged and swallowed rather than thrown.
  try {
    const message = await interaction.fetchReply();
    await store.setMessageId(game.id, message.id);
  } catch (err) {
    console.error(`[cawlender] could not record message id for game ${game.id}:`, err.message);
  }
}

async function executeList(interaction) {
  const games = await store.getGamesForUserInGuild(interaction.guildId, interaction.user.id);

  if (games.length === 0) {
    await interaction.reply({ content: '🐦‍⬛ No games in your nest right now.', ephemeral: true });
    return;
  }

  await interaction.reply({ embeds: [buildGameListEmbed(games)], ephemeral: true });
}

// No setDefaultMemberPermissions restriction: `list` needs to be usable by
// any included player, not just organizers, and Discord's SlashCommandBuilder
// can't set different default permissions per subcommand. A server admin can
// still restrict either subcommand per-guild via Discord's Integrations UI.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('cawlender')
    .setDescription('Kenku-powered scheduling for your TTRPG sessions')
    .addSubcommand((sub) => sub.setName('list').setDescription('Show your upcoming and recent games in this server'))
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start a new game and propose candidate times')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Session name, e.g. "Curse of Strahd - Session 12"').setRequired(true),
        )
        .addUserOption((opt) => opt.setName('player1').setDescription('A player to include').setRequired(true))
        .addUserOption((opt) => opt.setName('player2').setDescription('A player to include').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('time1')
            .setDescription('Candidate time 1 — e.g. "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('time2')
            .setDescription('Candidate time 2 — e.g. "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('timezone')
            .setDescription('Timezone — start typing to pick a suggestion, or enter a raw offset like -04:00')
            .setRequired(true)
            .setAutocomplete(true),
        )
        .addUserOption((opt) => opt.setName('player3').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player4').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player5').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player6').setDescription('A player to include').setRequired(false))
        .addStringOption((opt) =>
          opt
            .setName('time3')
            .setDescription('Candidate time 3 — e.g. "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00')
            .setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName('time4')
            .setDescription('Candidate time 4 — e.g. "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00')
            .setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName('time5')
            .setDescription('Candidate time 5 — e.g. "tomorrow 7pm", "sept 15 7:30pm", or 2026-09-15 19:00')
            .setRequired(false),
        ),
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'start') return executeStart(interaction);
    if (sub === 'list') return executeList(interaction);
  },

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused();
    await interaction.respond(buildTimezoneChoices(focused));
  },
};
