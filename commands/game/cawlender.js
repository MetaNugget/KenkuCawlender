const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const store = require('../../lib/gameStore');
const { buildPollEmbed, buildPollComponents } = require('../../lib/pollView');

const DATE_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const TZ_RE = /^(Z|[+-]\d{2}:\d{2})$/;

// v1 caps out at 6 players / 5 candidate times via fixed options — simplest
// thing that works with discord.js's native, type-checked option UI. A
// UserSelectMenu or modal could support arbitrary group sizes later.
function parseDate(dateStr, tz) {
  if (!DATE_RE.test(dateStr) || !TZ_RE.test(tz)) return null;
  const iso = `${dateStr.replace(' ', 'T')}:00${tz === 'Z' ? 'Z' : tz}`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cawlender')
    .setDescription('Kenku-powered scheduling for your TTRPG sessions')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents)
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start a new game and propose candidate times')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('Session name, e.g. "Curse of Strahd - Session 12"').setRequired(true),
        )
        .addUserOption((opt) => opt.setName('player1').setDescription('A player to include').setRequired(true))
        .addStringOption((opt) =>
          opt.setName('time1').setDescription('Candidate time 1, format: YYYY-MM-DD HH:MM').setRequired(true),
        )
        .addStringOption((opt) =>
          opt.setName('time2').setDescription('Candidate time 2, format: YYYY-MM-DD HH:MM').setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('timezone')
            .setDescription('UTC offset for all times above, e.g. -04:00, +05:30, or Z for UTC')
            .setRequired(true),
        )
        .addUserOption((opt) => opt.setName('player2').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player3').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player4').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player5').setDescription('A player to include').setRequired(false))
        .addUserOption((opt) => opt.setName('player6').setDescription('A player to include').setRequired(false))
        .addStringOption((opt) =>
          opt.setName('time3').setDescription('Candidate time 3, format: YYYY-MM-DD HH:MM').setRequired(false),
        )
        .addStringOption((opt) =>
          opt.setName('time4').setDescription('Candidate time 4, format: YYYY-MM-DD HH:MM').setRequired(false),
        )
        .addStringOption((opt) =>
          opt.setName('time5').setDescription('Candidate time 5, format: YYYY-MM-DD HH:MM').setRequired(false),
        ),
    ),

  async execute(interaction) {
    if (interaction.options.getSubcommand() !== 'start') return;

    const title = interaction.options.getString('title');
    const timezone = interaction.options.getString('timezone');

    const players = [1, 2, 3, 4, 5, 6].map((n) => interaction.options.getUser(`player${n}`)).filter(Boolean);
    const includedUserIds = [...new Set(players.map((u) => u.id))];

    const rawTimes = [1, 2, 3, 4, 5].map((n) => interaction.options.getString(`time${n}`)).filter(Boolean);

    const options = [];
    const problems = [];
    rawTimes.forEach((raw, i) => {
      const date = parseDate(raw, timezone);
      if (!date) {
        problems.push(`time${i + 1}: "${raw}" — couldn't parse (expected \`YYYY-MM-DD HH:MM\`)`);
        return;
      }
      if (date.getTime() <= Date.now()) {
        problems.push(`time${i + 1}: "${raw}" is in the past`);
        return;
      }
      options.push({ label: raw, timestamp: Math.floor(date.getTime() / 1000) });
    });

    if (problems.length > 0) {
      await interaction.reply({
        content: `🐦 I couldn't put this poll together:\n${problems.join('\n')}`,
        ephemeral: true,
      });
      return;
    }

    if (options.length < 2) {
      await interaction.reply({ content: '🐦 Give me at least two valid candidate times to put to a vote.', ephemeral: true });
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
      embeds: [buildPollEmbed(game, {})],
      components: buildPollComponents(game),
    });
  },
};
