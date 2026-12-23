import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { config, getActiveLlmProvider } from './config.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createChatRouter } from './routes/chat.js';
import { createAskRouter } from './routes/ask.js';

export function createApp({ store, pubsub, rateLimiter, simulator, wsHub }) {
  const app = express();

  app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin, credentials: true }));
  app.use(express.json({ limit: '256kb' }));

  const { requireAuth, requireAdmin, optionalAuth } = createAuthMiddleware(store);

  // Health endpoint (exact contract)
  app.get('/api/health', (_req, res) => {
    const wsStats = wsHub ? wsHub.getStats() : { totalConnected: 0, byMatch: {} };
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      db: store.driver,
      pubsub: pubsub.mode,
      llm: getActiveLlmProvider(),
      simulatorRunning: simulator.isRunning(),
      wsConnections: wsStats.totalConnected,
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  // API Routes
  app.use('/api/auth', createAuthRouter({ store, requireAuth }));
  app.use('/api/matches', createMatchesRouter({ store, simulator, requireAdmin }));
  app.use('/api/matches/:id', createPredictionsRouter({ store, requireAuth }));
  app.use('/api/matches/:id/chat', createChatRouter({ store, pubsub, rateLimiter, requireAuth }));
  app.use('/api/matches/:id/ask', createAskRouter({ store, optionalAuth }));

  // Unknown API route
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Serve built frontend if available (single-command production run)
  if (fs.existsSync(config.frontendDistDir)) {
    app.use(express.static(config.frontendDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(config.frontendDistDir, 'index.html'));
    });
  }

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[api] error:', err.message);
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }
    return res.status(err.status || 500).json({
      error: config.nodeEnv === 'production' ? 'Internal server error' : err.message,
    });
  });

  return app;
}
