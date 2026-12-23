import express from 'express';
import { askMatch } from '../services/aiService.js';

export function createAskRouter({ store, optionalAuth }) {
  const router = express.Router({ mergeParams: true });

  router.post('/', optionalAuth, async (req, res, next) => {
    try {
      const match = store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: `Match "${req.params.id}" not found` });
      }
      const question = String(req.body?.question || '').trim();
      if (!question) {
        return res.status(400).json({ error: 'question is required' });
      }
      if (question.length > 300) {
        return res.status(400).json({ error: 'question must be 300 characters or fewer' });
      }

      const allBalls = store.getAllBalls(match.id);
      const inningsSummaries = store.getInningsSummaries(match.id);
      const result = await askMatch(match, allBalls, question, inningsSummaries);

      return res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
