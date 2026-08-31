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

// A second sorted set drives auto-expiry of unconfirmed games: member =
// gameId, score = the latest (max) candidate timestamp. The scheduler tick
// reads this the same way it reads REMINDERS_KEY, so an unconfirmed game
// whose candidate times have all passed gets flipped to 'expired' instead of
// sitting there looking open to vote forever.
const EXPIRATIONS_KEY = 'cawlender:expirations';

const gameKey = (gameId) => `cawlender:game:${gameId}`;
const votesKey = (gameId) => `cawlender:game:${gameId}:votes`;

const maxTimestamp = (options) => Math.max(...options.map((o) => o.timestamp));
const earliestFutureTimestamp = (options, nowUnix) =>
  Math.min(...options.map((o) => o.timestamp).filter((ts) => ts > nowUnix));

async function createGame({ guildId, channelId, organizerId, title, includedUserIds, options }) {
  const game = {
    id: crypto.randomUUID(),
    guildId,
    channelId,
    organizerId,
    title,
    includedUserIds,
    options, // [{ label, timestamp }], timestamp = unix seconds
    status: 'voting', // voting | confirmed | cancelled | expired
    confirmedOptionIndex: null,
    messageId: null,
    createdAt: Math.floor(Date.now() / 1000),
  };

  // TTL must cover the latest candidate time, not just a flat window — a
  // game proposing dates further out than GAME_TTL_SECONDS would otherwise
  // get deleted by Redis before the session it's scheduling ever happens.
  const nowUnix = Math.floor(Date.now() / 1000);
  const ttl = Math.max(GAME_TTL_SECONDS, maxTimestamp(options) - nowUnix + CONFIRMED_GRACE_SECONDS);
  await redis.set(gameKey(game.id), JSON.stringify(game), 'EX', ttl);
  await redis.zadd(EXPIRATIONS_KEY, maxTimestamp(options), game.id);

  return game;
}

async function getGame(gameId) {
  const raw = await redis.get(gameKey(gameId));
  return raw ? JSON.parse(raw) : null;
}

async function saveGame(game) {
  await redis.set(gameKey(game.id), JSON.stringify(game), 'KEEPTTL');
}

async function setMessageId(gameId, messageId) {
  const game = await getGame(gameId);
  if (!game) return null;
  game.messageId = messageId;
  await saveGame(game);
  return game;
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
  await redis.zrem(EXPIRATIONS_KEY, gameId); // resolved; no longer a candidate for auto-expiry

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
  await redis.zrem(EXPIRATIONS_KEY, gameId); // resolved; no longer a candidate for auto-expiry
  return game;
}

async function getDueReminders(nowUnix) {
  return redis.zrangebyscore(REMINDERS_KEY, '-inf', nowUnix);
}

async function clearReminder(gameId) {
  await redis.zrem(REMINDERS_KEY, gameId);
}

async function getDueExpirations(nowUnix) {
  return redis.zrangebyscore(EXPIRATIONS_KEY, '-inf', nowUnix);
}

async function clearExpiration(gameId) {
  await redis.zrem(EXPIRATIONS_KEY, gameId);
}

// Scale is small (a friend group's worth of games), so a full SCAN +
// in-memory filter is intentional here rather than a secondary index.
async function getGamesForUserInGuild(guildId, userId) {
  const nowUnix = Math.floor(Date.now() / 1000);

  let cursor = '0';
  const gameKeys = [];
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'cawlender:game:*', 'COUNT', 100);
    cursor = next;
    // cawlender:game:{id} has 3 ':'-segments; cawlender:game:{id}:votes has
    // 4 — this excludes the votes hash from a naive prefix match.
    gameKeys.push(...keys.filter((key) => key.split(':').length === 3));
  } while (cursor !== '0');

  if (gameKeys.length === 0) return [];

  const raws = await redis.mget(gameKeys);
  const games = raws.filter(Boolean).map((raw) => JSON.parse(raw));

  const relevant = games.filter((game) => {
    if (game.guildId !== guildId) return false;
    if (game.organizerId !== userId && !game.includedUserIds.includes(userId)) return false;
    if (game.status === 'voting' || game.status === 'confirmed') return true;
    if (game.status === 'cancelled') return maxTimestamp(game.options) > nowUnix;
    return false; // expired, or anything else
  });

  const withTimestamp = relevant.map((game) => ({
    ...game,
    listTimestamp:
      game.status === 'confirmed'
        ? game.options[game.confirmedOptionIndex].timestamp
        : earliestFutureTimestamp(game.options, nowUnix),
  }));
  withTimestamp.sort((a, b) => a.listTimestamp - b.listTimestamp);
  return withTimestamp;
}

module.exports = {
  createGame,
  getGame,
  saveGame,
  setMessageId,
  toggleVote,
  getVotes,
  confirmGame,
  cancelGame,
  getDueReminders,
  clearReminder,
  getDueExpirations,
  clearExpiration,
  getGamesForUserInGuild,
};
