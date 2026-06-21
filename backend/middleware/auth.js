const jwt = require('jsonwebtoken');

function requireAuth(req, res, next) {
  const header = req.headers['authorization'];
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token manquant' });
  }
  const token = header.slice(7);
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Token invalide ou expiré' });
  }
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Accès réservé à l\'administrateur' });
    }
    next();
  });
}

function requireLevel(minLevel) {
  const order = { PP0: 0, PP1: 1, PP2: 2, PP3: 3 };
  return (req, res, next) => {
    requireAuth(req, res, () => {
      if (req.user.role === 'admin') return next();
      if ((order[req.user.accessLevel] ?? -1) >= (order[minLevel] ?? 99)) return next();
      return res.status(403).json({ error: 'Niveau d\'accès insuffisant' });
    });
  };
}

module.exports = { requireAuth, requireAdmin, requireLevel };
