import { createClient } from 'redis';
import EventEmitter from 'node:events';

const CHANNEL_PREFIX = 'krikbuzz:match:';
const ALL_PATTERN = 'krikbuzz:match:*';

/**
 * Pub/Sub fan-out bus supporting Redis Pub/Sub for multi-instance WebSocket scaling (G1),
 * with automatic local in-process fallback when Redis is unavailable.
 */
export async function createPubSubBus({ redisUrl, instanceId, disabled = false } = {}) {
  const localBus = new EventEmitter();
  localBus.setMaxListeners(100);

  let mode = 'local';
  let pubClient = null;
  let subClient = null;

  const handlers = new Set();

  function dispatch(matchId, event) {
    for (const fn of handlers) {
      try {
        fn(matchId, event);
      } catch (err) {
        console.error('[pubsub] handler error:', err.message);
      }
    }
  }

  if (!disabled && redisUrl) {
    try {
      pubClient = createClient({
        url: redisUrl,
        socket: {
          connectTimeout: 2000,
          reconnectStrategy: (retries) => {
            if (retries > 5) return false;
            return Math.min(retries * 200, 1500);
          },
        },
      });
      subClient = pubClient.duplicate();

      pubClient.on('error', () => {});
      subClient.on('error', () => {});

      await Promise.all([pubClient.connect(), subClient.connect()]);

      await subClient.pSubscribe(ALL_PATTERN, (rawMessage, channel) => {
        try {
          const matchId = channel.slice(CHANNEL_PREFIX.length);
          const payload = JSON.parse(rawMessage);
          dispatch(matchId, payload);
        } catch (err) {
          console.error('[pubsub] invalid message:', err.message);
        }
      });

      mode = 'redis';
      console.log(`[pubsub] connected to Redis (${redisUrl}) as ${instanceId}`);
    } catch (err) {
      console.warn(`[pubsub] Redis unavailable (${err.message}); falling back to local EventEmitter`);
      if (pubClient) {
        try { await pubClient.disconnect(); } catch {}
      }
      if (subClient) {
        try { await subClient.disconnect(); } catch {}
      }
      pubClient = null;
      subClient = null;
      mode = 'local';
    }
  }

  localBus.on('event', ({ matchId, event }) => dispatch(matchId, event));

  return {
    get mode() {
      return mode;
    },
    get redisClient() {
      return mode === 'redis' && pubClient?.isOpen ? pubClient : null;
    },

    subscribe(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },

    async publish(matchId, event) {
      const envelope = {
        ...event,
        originInstance: instanceId,
        publishedAt: Date.now(),
      };

      if (mode === 'redis' && pubClient?.isOpen) {
        try {
          await pubClient.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(envelope));
          return;
        } catch (err) {
          console.warn('[pubsub] publish failed, falling back locally:', err.message);
        }
      }

      // Immediate local delivery
      localBus.emit('event', { matchId, event: envelope });
    },

    async close() {
      handlers.clear();
      if (subClient?.isOpen) {
        try { await subClient.pUnsubscribe(ALL_PATTERN); } catch {}
        try { await subClient.quit(); } catch {}
      }
      if (pubClient?.isOpen) {
        try { await pubClient.quit(); } catch {}
      }
    },
  };
}
