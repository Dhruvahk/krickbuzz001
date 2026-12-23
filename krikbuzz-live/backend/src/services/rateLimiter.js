/**
 * Sliding-window rate limiter.
 * Uses Redis sorted sets when available (accurate across multiple API instances),
 * and seamlessly falls back to an in-memory map if Redis is unavailable.
 */
export function createRateLimiter({ limit = 5, windowMs = 10_000, redisClient = null, prefix = 'kb:rl' } = {}) {
  const memoryBuckets = new Map();

  function checkMemory(key, now) {
    const cutoff = now - windowMs;
    const prev = memoryBuckets.get(key) || [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= limit) {
      const oldest = recent[0];
      const retryAfterMs = Math.max(100, oldest + windowMs - now);
      memoryBuckets.set(key, recent);
      return {
        allowed: false,
        remaining: 0,
        limit,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(now);
    memoryBuckets.set(key, recent);

    // Opportunistic cleanup so the map never grows unbounded
    if (memoryBuckets.size > 5000) {
      for (const [k, list] of memoryBuckets.entries()) {
        if (!list.length || list[list.length - 1] <= cutoff) {
          memoryBuckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, limit - recent.length),
      limit,
      retryAfterSec: 0,
    };
  }

  return {
    async check(key) {
      const now = Date.now();
      const redisKey = `${prefix}:${key}`;

      if (redisClient && redisClient.isOpen) {
        try {
          const cutoff = now - windowMs;
          const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

          const multi = redisClient.multi();
          multi.zRemRangeByScore(redisKey, 0, cutoff);
          multi.zCard(redisKey);
          const results = await multi.exec();
          const currentCount = Number(results?.[1] ?? 0);

          if (currentCount >= limit) {
            const oldest = await redisClient.zRangeWithScores(redisKey, 0, 0);
            const oldestTs = oldest?.[0]?.score ?? now;
            const retryAfterMs = Math.max(100, oldestTs + windowMs - now);
            return {
              allowed: false,
              remaining: 0,
              limit,
              retryAfterSec: Math.ceil(retryAfterMs / 1000),
            };
          }

          await redisClient
            .multi()
            .zAdd(redisKey, { score: now, value: member })
            .pExpire(redisKey, windowMs + 1000)
            .exec();

          return {
            allowed: true,
            remaining: Math.max(0, limit - currentCount - 1),
            limit,
            retryAfterSec: 0,
          };
        } catch {
          return checkMemory(key, now);
        }
      }

      return checkMemory(key, now);
    },

    reset(key) {
      memoryBuckets.delete(key);
    },
  };
}
