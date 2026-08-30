const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const STATUS_TEXT = {
  voting: '🗳️ Voting open',
  confirmed: '✅ Confirmed',
  cancelled: '❌ Cancelled',
};

const STATUS_COLOR = {
  voting: 0x5865f2,
  confirmed: 0x57f287,
  cancelled: 0xed4245,
};

function buildPollEmbed(game, votes) {
  const tally = game.options.map(() => 0);
  for (const optionIndex of Object.values(votes)) {
    if (tally[optionIndex] !== undefined) tally[optionIndex] += 1;
  }

  const embed = new EmbedBuilder()
    .setColor(STATUS_COLOR[game.status])
    .setTitle(`🐦‍⬛ ${game.title}`)
    .setDescription(
      [
        STATUS_TEXT[game.status],
        `Organizer: <@${game.organizerId}>`,
        `Players: ${game.includedUserIds.map((id) => `<@${id}>`).join(', ')}`,
      ].join('\n'),
    )
    .setFooter({ text: `Game ID: ${game.id.slice(0, 8)}` });

  game.options.forEach((option, i) => {
    const isWinner = game.status === 'confirmed' && game.confirmedOptionIndex === i;
    embed.addFields({
      name: `${isWinner ? '🏆 ' : ''}Option ${i + 1}`,
      // Discord renders <t:unix:FORMAT> in each viewer's own local time/locale,
      // so every player sees the correct time without us knowing their timezone.
      value: `<t:${option.timestamp}:F>  (<t:${option.timestamp}:R>)\n${tally[i]} vote${tally[i] === 1 ? '' : 's'}`,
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
        .setLabel(`Vote: Option ${i + 1}`)
        .setStyle(ButtonStyle.Primary),
    ),
  );

  const confirmRow = new ActionRowBuilder().addComponents(
    game.options.map((_, i) =>
      new ButtonBuilder()
        .setCustomId(`cw:c:${game.id}:${i}`)
        .setLabel(`Confirm ${i + 1}`)
        .setStyle(ButtonStyle.Success),
    ),
  );

  const cancelRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cw:x:${game.id}`).setLabel('Cancel Game').setStyle(ButtonStyle.Danger),
  );

  return [voteRow, confirmRow, cancelRow];
}

module.exports = { buildPollEmbed, buildPollComponents };
