const express = require('express');
const bcrypt  = require('bcryptjs');
const db      = require('../db');
const { requireAdmin, requireAuth } = require('../middleware/auth');

const router = express.Router();

// ══════════════════════════════════════════
// GESTION DES UTILISATEURS (codes MDP)
// ══════════════════════════════════════════

// GET /api/admin/users
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT id, code, pole, page, access_level, flux, label, actif, created_at FROM users ORDER BY access_level, pole, code'
    );
    res.json(rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /api/admin/users — Créer un utilisateur
router.post('/users', requireAdmin, async (req, res) => {
  const { code, mdp, pole, page, access_level, flux, label } = req.body;
  if (!code || !mdp || !access_level)
    return res.status(400).json({ error: 'code, mdp, access_level requis' });
  if (mdp.length < 4) return res.status(400).json({ error: 'MDP trop court (min 4 car.)' });

  try {
    const hash = await bcrypt.hash(mdp, 10);
    const { rows } = await db.query(
      `INSERT INTO users (code, mdp_hash, pole, page, access_level, flux, label)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, code, pole, page, access_level, flux, label, actif`,
      [code.toUpperCase(), hash, pole||null, page||null, access_level, flux||null, label||null]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Ce code existe déjà' });
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// PUT /api/admin/users/:id — Modifier (label, pole, page, flux, actif)
router.put('/users/:id', requireAdmin, async (req, res) => {
  const allowed = ['label','pole','page','flux','access_level','actif'];
  const updates = [], vals = [];
  let i = 1;

  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      updates.push(`${key} = $${i++}`);
      vals.push(req.body[key]);
    }
  }
  if (!updates.length) return res.status(400).json({ error: 'Aucun champ fourni' });
  vals.push(req.params.id);

  try {
    const { rows } = await db.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${i} RETURNING id, code, pole, page, access_level, flux, label, actif`,
      vals
    );
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /api/admin/users/:id/reset-password — Réinitialiser le MDP
router.post('/users/:id/reset-password', requireAdmin, async (req, res) => {
  const { newMdp } = req.body;
  if (!newMdp || newMdp.length < 4) return res.status(400).json({ error: 'MDP invalide' });

  try {
    const hash = await bcrypt.hash(newMdp, 10);
    const { rowCount } = await db.query(
      'UPDATE users SET mdp_hash = $1 WHERE id = $2', [hash, req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Introuvable' });
    res.json({ message: 'Mot de passe réinitialisé' });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// POST /api/admin/users/:id/change-code — Changer le code d'accès
router.post('/users/:id/change-code', requireAdmin, async (req, res) => {
  const { newCode } = req.body;
  if (!newCode) return res.status(400).json({ error: 'newCode requis' });

  try {
    const { rows } = await db.query(
      'UPDATE users SET code = $1 WHERE id = $2 RETURNING id, code, label',
      [newCode.toUpperCase(), req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    res.json(rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Code déjà utilisé' });
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// DELETE /api/admin/users/:id
router.delete('/users/:id', requireAdmin, async (req, res) => {
  try {
    const { rowCount } = await db.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Introuvable' });
    res.json({ message: 'Supprimé' });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ══════════════════════════════════════════
// CONFIGURATION (SLA, delete_password…)
// ══════════════════════════════════════════

// GET /api/admin/config
router.get('/config', requireAuth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT key, value FROM config ORDER BY key');
    const result = {};
    rows.forEach(r => { result[r.key] = r.value; });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// PUT /api/admin/config/:key
router.put('/config/:key', requireAdmin, async (req, res) => {
  const { value } = req.body;
  if (value === undefined) return res.status(400).json({ error: 'value requis' });

  try {
    await db.query(
      `INSERT INTO config (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [req.params.key, JSON.stringify(value)]
    );
    res.json({ key: req.params.key, value });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ══════════════════════════════════════════
// JOURNAL D'AUDIT
// ══════════════════════════════════════════

// GET /api/admin/audit?limit=30
router.get('/audit', requireAdmin, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '50'), 200);
  try {
    const { rows } = await db.query(
      'SELECT * FROM audit_log ORDER BY happened_at DESC LIMIT $1', [limit]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ══════════════════════════════════════════
// STATISTIQUES GLOBALES
// ══════════════════════════════════════════

// GET /api/admin/stats
router.get('/stats', requireAdmin, async (req, res) => {
  try {
    const [esc, users, inds, daily] = await Promise.all([
      db.query("SELECT status, COUNT(*) FROM escalations GROUP BY status"),
      db.query("SELECT access_level, COUNT(*) FROM users WHERE actif=true GROUP BY access_level"),
      db.query("SELECT COUNT(*) FROM sqcdp_indicators"),
      db.query("SELECT COUNT(DISTINCT date) FROM sqcdp_daily WHERE date >= NOW() - INTERVAL '30 days'"),
    ]);
    res.json({
      escalations: esc.rows,
      users: users.rows,
      indicators: parseInt(inds.rows[0].count),
      activeDays30: parseInt(daily.rows[0].count),
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
