import { verifyToken, sanitizeUser } from '../services/authService.js';

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function createAuthMiddleware(store) {
  function requireAuth(req, res, next) {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required. Provide Bearer token.' });
    }
    try {
      const payload = verifyToken(token);
      const user = store.getUserById(payload.sub);
      if (!user) {
        return res.status(401).json({ error: 'Invalid session: user not found' });
      }
      req.user = sanitizeUser(user);
      next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  }

  function requireAdmin(req, res, next) {
    requireAuth(req, res, () => {
      if (req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Admin role required for this action' });
      }
      next();
    });
  }

  function optionalAuth(req, _res, next) {
    const token = extractToken(req);
    if (!token) return next();
    try {
      const payload = verifyToken(token);
      const user = store.getUserById(payload.sub);
      if (user) req.user = sanitizeUser(user);
    } catch {
      // Ignore invalid token on optional auth routes
    }
    next();
  }

  return { requireAuth, requireAdmin, optionalAuth };
}
