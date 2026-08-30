const store = require('./gameStore');
const { buildPollEmbed, buildPollComponents } = require('./pollView');

async function refresh(interaction, game) {
  const votes = await store.getVotes(game.id);
  await interaction.update({
    embeds: [buildPollEmbed(game, votes)],
    components: buildPollComponents(game),
  });
}

async function handleVote(interaction, gameId, optionIndex) {
  const game = await store.getGame(gameId);
  if (!game) {
    await interaction.reply({ content: '🐦 This game no longer exists.', ephemeral: true });
    return;
  }
  if (!game.includedUserIds.includes(interaction.user.id)) {
    await interaction.reply({ content: "🐦 You're not one of the included players for this game.", ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: '🐦 Voting is closed for this game.', ephemeral: true });
    return;
  }

  await store.recordVote(gameId, interaction.user.id, optionIndex);
  await refresh(interaction, game);
}

async function handleConfirm(interaction, gameId, optionIndex) {
  const game = await store.getGame(gameId);
  if (!game) {
    await interaction.reply({ content: '🐦 This game no longer exists.', ephemeral: true });
    return;
  }
  if (interaction.user.id !== game.organizerId) {
    await interaction.reply({ content: '🐦 Only the organizer can confirm a time.', ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: '🐦 This game is already resolved.', ephemeral: true });
    return;
  }

  const confirmed = await store.confirmGame(gameId, optionIndex);
  await refresh(interaction, confirmed);
}

async function handleCancel(interaction, gameId) {
  const game = await store.getGame(gameId);
  if (!game) {
    await interaction.reply({ content: '🐦 This game no longer exists.', ephemeral: true });
    return;
  }
  if (interaction.user.id !== game.organizerId) {
    await interaction.reply({ content: '🐦 Only the organizer can cancel this game.', ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: '🐦 This game is already resolved.', ephemeral: true });
    return;
  }

  const cancelled = await store.cancelGame(gameId);
  await refresh(interaction, cancelled);
}

module.exports = { handleVote, handleConfirm, handleCancel };
