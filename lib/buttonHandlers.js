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
    await interaction.reply({ content: "🐦‍⬛ That game's flown the coop — I can't find it anymore.", ephemeral: true });
    return;
  }
  if (!game.includedUserIds.includes(interaction.user.id)) {
    await interaction.reply({ content: "🐦‍⬛ You're not part of this flock — ask the organizer to add you.", ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: "🐦‍⬛ Voting's closed on this one — the flock has spoken.", ephemeral: true });
    return;
  }

  await store.recordVote(gameId, interaction.user.id, optionIndex);
  await refresh(interaction, game);
}

async function handleConfirm(interaction, gameId, optionIndex) {
  const game = await store.getGame(gameId);
  if (!game) {
    await interaction.reply({ content: "🐦‍⬛ That game's flown the coop — I can't find it anymore.", ephemeral: true });
    return;
  }
  if (interaction.user.id !== game.organizerId) {
    await interaction.reply({ content: '🐦‍⬛ Only the organizer gets to make the final call on this one.', ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: "🐦‍⬛ This one's already settled — nothing left to do here.", ephemeral: true });
    return;
  }

  const confirmed = await store.confirmGame(gameId, optionIndex);
  await refresh(interaction, confirmed);
}

async function handleCancel(interaction, gameId) {
  const game = await store.getGame(gameId);
  if (!game) {
    await interaction.reply({ content: "🐦‍⬛ That game's flown the coop — I can't find it anymore.", ephemeral: true });
    return;
  }
  if (interaction.user.id !== game.organizerId) {
    await interaction.reply({ content: '🐦‍⬛ Only the organizer can call this one off.', ephemeral: true });
    return;
  }
  if (game.status !== 'voting') {
    await interaction.reply({ content: "🐦‍⬛ This one's already settled — nothing left to do here.", ephemeral: true });
    return;
  }

  const cancelled = await store.cancelGame(gameId);
  await refresh(interaction, cancelled);
}

module.exports = { handleVote, handleConfirm, handleCancel };
