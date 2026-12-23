import express from 'express';
import { computeMatchScorecard } from '../services/cricketEngine.js';

export function createMatchesRouter({ store, simulator, requireAdmin }) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    const matches = store.listMatches().map((match) => {
      const balls = store.getAllBalls(match.id);
      const scorecard = computeMatchScorecard(match, balls);
      return {
        ...match,
        lastSeq: scorecard.lastSeq,
        scorecard,
      };
    });
    return res.json({ matches });
  });

  router.get('/:id', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }
    const balls = store.getAllBalls(match.id);
    const scorecard = computeMatchScorecard(match, balls);
    const inningsSummaries = store.getInningsSummaries(match.id);
    return res.json({
      match,
      scorecard,
      inningsSummaries,
      simulatorRunning: match.id === 'demo' ? simulator.isRunning() : false,
    });
  });

  router.get('/:id/balls', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) {
      return res.status(404).json({ error: `Match "${req.params.id}" not found` });
    }
    const sinceRaw = req.query.since;
    const since = sinceRaw !== undefined && sinceRaw !== '' ? Math.max(0, Math.floor(Number(sinceRaw) || 0)) : 0;
    const balls = store.getBallsSince(match.id, since);
    return res.json({ balls, lastSeq: store.getLastSeq(match.id), since });
  });

  // Admin-only simulation endpoint
  router.post('/:id/simulate', requireAdmin, async (req, res, next) => {
    try {
      const match = store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: `Match "${req.params.id}" not found` });
      }

      const action = String(req.body?.action || 'ball').toLowerCase();

      if (action === 'start') {
        simulator.start();
        return res.json({ action: 'start', simulatorRunning: simulator.isRunning(), matchId: match.id });
      }
      if (action === 'stop') {
        simulator.stop();
        return res.json({ action: 'stop', simulatorRunning: simulator.isRunning(), matchId: match.id });
      }
      if (action === 'reset') {
        const updated = await simulator.reset(match.id);
        return res.json({ action: 'reset', match: updated, simulatorRunning: simulator.isRunning() });
      }

      // Default: deliver one ball immediately (optionally custom outcome from admin UI)
      const customOutcome = req.body?.ball || (req.body?.runsOffBat !== undefined || req.body?.isWicket !== undefined || req.body?.extraType !== undefined
        ? req.body
        : null);

      const result = await simulator.stepBall(match.id, customOutcome);
      return res.status(201).json({
        action: 'ball',
        ball: result.ball,
        scorecard: result.scorecard,
        match: result.match,
        simulatorRunning: simulator.isRunning(),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
