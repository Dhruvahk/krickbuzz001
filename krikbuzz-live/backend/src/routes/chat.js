import express from 'express';
import { moderateMessage } from '../services/aiService.js';
import { config } from '../config.js';

export function createChatRouter({ store, pubsub, rateLimiter, requireAuth }) {
  const router = express.Router({ mergeParams: true });

  router.get('/', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const messages = store.getRecentChat(match.id, limit);
    return res.json({ messages });
  });

  router.post('/', requireAuth, async (req, res, next) => {
    try {
      const match = store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: `Match "${req.params.id}" not found` });
      }

      const text = String(req.body?.text || '').trim();
      if (!text) {
        return res.status(400).json({ error: 'Message text is required' });
      }
      if (text.length > config.chat.maxLength) {
        return res.status(400).json({ error: `Message must be ${config.chat.maxLength} characters or fewer` });
      }

      // AI / guardrail moderation before storing or broadcasting (HTTP 422 on abuse).
      // Deterministic rules run with zero LLM cost; rate limit tracks accepted messages.
      const mod = await moderateMessage(text);
      if (!mod.allowed) {
        return res.status(422).json({
          error: mod.reason || 'Message blocked by AI moderation',
          flagged: true,
          category: mod.category,
          source: mod.source,
        });
      }

      // Rate limit: 5 messages per 10 seconds per user
      const rl = await rateLimiter.check(`${match.id}:${req.user.id}`);
      if (!rl.allowed) {
        res.set('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({
          error: `Rate limit exceeded: max ${config.chat.rateLimitCount} messages per ${config.chat.rateLimitWindowMs / 1000} seconds. Try again in ${rl.retryAfterSec}s.`,
          retryAfterSec: rl.retryAfterSec,
        });
      }

      const message = store.createChatMessage({
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        text,
      });

      await pubsub.publish(match.id, {
        type: 'chat',
        matchId: match.id,
        message,
      });

      return res.status(201).json({
        message,
        rateLimit: { remaining: rl.remaining, limit: rl.limit },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
