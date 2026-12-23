import express from 'express';
import { isValidBucket, isOverLocked, PREDICTION_BUCKETS } from '../services/cricketEngine.js';

export function createPredictionsRouter({ store, requireAuth }) {
  const router = express.Router({ mergeParams: true });

  router.post('/predictions', requireAuth, (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = String(req.body?.bucket || '').trim();

    if (![1, 2].includes(innings)) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.oversLimit) {
      return res.status(400).json({ error: `over must be an integer between 1 and ${match.oversLimit}` });
    }
    if (!isValidBucket(bucket)) {
      return res.status(400).json({ error: `bucket must be one of: ${PREDICTION_BUCKETS.join(', ')}` });
    }

    const allBalls = store.getAllBalls(match.id);
    const lock = isOverLocked(allBalls, innings, over, match.oversLimit);
    if (lock.locked) {
      return res.status(409).json({ error: lock.reason, locked: true });
    }

    try {
      const prediction = store.createPrediction({
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        innings,
        over,
        bucket,
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE constraint')) {
        return res.status(409).json({
          error: `You have already predicted innings ${innings} over ${over}`,
          duplicate: true,
        });
      }
      throw err;
    }
  });

  router.get('/predictions/me', requireAuth, (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }
    const predictions = store.getUserPredictions(match.id, req.user.id);
    return res.json({ predictions });
  });

  router.get('/leaderboard', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }
    const leaderboard = store.getLeaderboard(match.id, 50);
    return res.json({ matchId: match.id, leaderboard, updatedAt: new Date().toISOString() });
  });

  return router;
}
