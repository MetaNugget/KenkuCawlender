const crypto = require('node:crypto');
const redis = require('../redisClient');

const GAME_TTL_SECONDS = 60 * 60 * 24 * 30; // unconfirmed games self-clean after 30 days
const CONFIRMED_GRACE_SECONDS = 60 * 60 * 24 * 2; // keep confirmed games 2 days past the session
const REMINDER_LEAD_SECONDS = 60 * 60 * 24; // 24 hours ahead

// A single sorted set drives every scheduled reminder: member = gameId,
// score = the unix timestamp the reminder is due. This is what makes
// reminders survive a restart — the scheduler tick just re-reads this key
// from Redis, there's no in-memory timer to lose.
const REMINDERS_KEY = 'cawlender:reminders';

const gameKey = (gameId) => `cawlender:game:${gameId}`;
const votesKey = (gameId) => `cawlender:game:${gameId}:votes`;

async function createGame({ guildId, channelId, organizerId, title, includedUserIds, options }) {
  const game = {
    id: crypto.randomUUID(),
    guildId,
    channelId,
    organizerId,
    title,
    includedUserIds,
    options, // [{ label, timestamp }], timestamp = unix seconds
    status: 'voting', // voting | confirmed | cancelled
    confirmedOptionIndex: null,
    createdAt: Math.floor(Date.now() / 1000),
  };
  await redis.set(gameKey(game.id), JSON.stringify(game), 'EX', GAME_TTL_SECONDS);
  return game;
}

async function getGame(gameId) {
  const raw = await redis.get(gameKey(gameId));
  return raw ? JSON.parse(raw) : null;
}

async function saveGame(game) {
  await redis.set(gameKey(game.id), JSON.stringify(game), 'KEEPTTL');
}

async function toggleVote(gameId, userId, optionIndex) {
  const key = votesKey(gameId);
  const raw = await redis.hget(key, userId);
  const current = raw ? JSON.parse(raw) : [];

  const idx = current.indexOf(optionIndex);
  const added = idx === -1;
  if (added) {
    current.push(optionIndex);
    current.sort((a, b) => a - b);
  } else {
    current.splice(idx, 1);
  }

  // Unguarded read-modify-write — same level of rigor confirmGame/cancelGame
  // already use on the whole game record; the only race is the same user
  // double-clicking two options within one round-trip, which just silently
  // drops one toggle and is self-correcting on the next click.
  if (current.length === 0) {
    await redis.hdel(key, userId); // keeps "present in map" == "has ≥1 vote"
  } else {
    await redis.hset(key, userId, JSON.stringify(current));
  }
  await redis.expire(key, GAME_TTL_SECONDS);

  return { added };
}

async function getVotes(gameId) {
  const raw = await redis.hgetall(votesKey(gameId));
  const votes = {};
  for (const [userId, json] of Object.entries(raw)) {
    votes[userId] = JSON.parse(json);
  }
  return votes;
}

async function confirmGame(gameId, optionIndex) {
  const game = await getGame(gameId);
  if (!game) return null;

  game.status = 'confirmed';
  game.confirmedOptionIndex = optionIndex;
  game.confirmedAt = Math.floor(Date.now() / 1000);
  await saveGame(game);

  const sessionTimestamp = game.options[optionIndex].timestamp;
  const reminderAt = sessionTimestamp - REMINDER_LEAD_SECONDS;
  await redis.zadd(REMINDERS_KEY, reminderAt, gameId);

  // Extend the key's TTL so it outlives the session instead of expiring
  // mid-poll if the confirmed date is far out.
  const ttl = Math.max(sessionTimestamp - Math.floor(Date.now() / 1000) + CONFIRMED_GRACE_SECONDS, GAME_TTL_SECONDS);
  await redis.expire(gameKey(gameId), ttl);
  await redis.expire(votesKey(gameId), ttl);

  return game;
}

async function cancelGame(gameId) {
  const game = await getGame(gameId);
  if (!game) return null;
  game.status = 'cancelled';
  await saveGame(game);
  await redis.zrem(REMINDERS_KEY, gameId); // defensive; shouldn't be scheduled yet
  return game;
}

async function getDueReminders(nowUnix) {
  return redis.zrangebyscore(REMINDERS_KEY, '-inf', nowUnix);
}

async function clearReminder(gameId) {
  await redis.zrem(REMINDERS_KEY, gameId);
}

module.exports = {
  createGame,
  getGame,
  saveGame,
  toggleVote,
  getVotes,
  confirmGame,
  cancelGame,
  getDueReminders,
  clearReminder,
};
