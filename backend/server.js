require('dotenv').config();
const express = require('express');
const cors    = require('cors');

const authRoutes        = require('./routes/auth');
const escalationsRoutes = require('./routes/escalations');
const sqcdpRoutes       = require('./routes/sqcdp');
const adminRoutes       = require('./routes/admin');

const app  = express();
const PORT = process.env.PORT || 4000;

// ── Middlewares globaux ────────────────────────────────────
app.use(cors({
  origin: (origin, cb) => cb(null, true), // Allow file:// and any local origin
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// ── Health check ───────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ── Routes ─────────────────────────────────────────────────
app.use('/api/auth',        authRoutes);
app.use('/api/escalations', escalationsRoutes);
app.use('/api/sqcdp',       sqcdpRoutes);
app.use('/api/admin',       adminRoutes);

// ── 404 ────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route inconnue : ${req.method} ${req.path}` });
});

// ── Erreurs non gérées ─────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ error: 'Erreur interne du serveur' });
});

app.listen(PORT, () => {
  console.log(`✅ Serveur démarré sur http://localhost:${PORT}`);
  console.log(`   Environnement : ${process.env.NODE_ENV || 'development'}`);
});
