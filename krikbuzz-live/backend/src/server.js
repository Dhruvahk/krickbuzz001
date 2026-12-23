import http from 'node:http';
import { config, getActiveLlmProvider } from './config.js';
import { createSqliteStore } from './db/sqliteStore.js';
import { createPubSubBus } from './services/pubsub.js';
import { createRateLimiter } from './services/rateLimiter.js';
import { createSimulator } from './services/simulator.js';
import { createWsHub } from './services/wsHub.js';
import { hashPassword } from './services/authService.js';
import { createApp } from './app.js';

export async function startServer(overrides = {}) {
  const opts = {
    port: overrides.port ?? config.port,
    host: overrides.host ?? config.host,
    dbPath: overrides.dbPath ?? config.dbPath,
    instanceId: overrides.instanceId ?? config.instanceId,
    simulatorEnabled: overrides.simulatorEnabled ?? config.simulator.enabled,
    simulatorIntervalMs: overrides.simulatorIntervalMs ?? config.simulator.intervalMs,
    simulatorOvers: overrides.simulatorOvers ?? config.simulator.overs,
    disableRedis: overrides.disableRedis ?? config.disableRedis,
    redisUrl: overrides.redisUrl ?? config.redisUrl,
  };

  const store = createSqliteStore(opts.dbPath);

  // Seed default admin account if not present (enforced server-side)
  if (!store.getUserByEmail(config.admin.email)) {
    store.createUser({
      email: config.admin.email,
      name: config.admin.name,
      passwordHash: hashPassword(config.admin.password),
      role: 'admin',
    });
    console.log(`[auth] seeded admin account: ${config.admin.email}`);
  }

  const pubsub = await createPubSubBus({
    redisUrl: opts.redisUrl,
    instanceId: opts.instanceId,
    disabled: opts.disableRedis,
  });

  const rateLimiter = createRateLimiter({
    limit: config.chat.rateLimitCount,
    windowMs: config.chat.rateLimitWindowMs,
    redisClient: pubsub.redisClient,
    prefix: 'kb:chat:rl',
  });

  const simulator = createSimulator({
    store,
    pubsub,
    intervalMs: opts.simulatorIntervalMs,
    enabled: opts.simulatorEnabled,
    overs: opts.simulatorOvers,
  });

  const server = http.createServer();
  const wsHub = createWsHub({ server, store, pubsub, instanceId: opts.instanceId });
  const app = createApp({ store, pubsub, rateLimiter, simulator, wsHub });

  server.on('request', app);

  await new Promise((resolve) => {
    server.listen(opts.port, opts.host, resolve);
  });

  const address = server.address();
  const actualPort = typeof address === 'object' ? address.port : opts.port;
  const llm = getActiveLlmProvider();

  if (opts.simulatorEnabled) {
    simulator.start();
  }

  console.log(
    `[krikbuzz-live] ${opts.instanceId} listening on http://localhost:${actualPort} | db=${store.driver} | pubsub=${pubsub.mode} | llm=${llm.name} | sim=${opts.simulatorEnabled ? 'on' : 'off'}`
  );

  async function shutdown() {
    simulator.stop();
    wsHub.close();
    await pubsub.close();
    await new Promise((resolve) => server.close(() => resolve()));
    store.close();
  }

  return { server, app, store, pubsub, simulator, wsHub, port: actualPort, shutdown };
}

// Run directly when executed as entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const instance = await startServer();
  const handleSignal = async (sig) => {
    console.log(`\n[krikbuzz-live] received ${sig}, shutting down...`);
    await instance.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}
