const Redis = require('ioredis');

// Exported directly (not wrapped) because gameStore.js needs strings, hashes,
// and a sorted set (for the reminder queue) — a thin get/set wrapper would
// just end up re-implementing most of ioredis's own API.
const redis = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');

redis.on('error', (err) => {
  console.error('Redis connection error:', err);
});

module.exports = redis;
