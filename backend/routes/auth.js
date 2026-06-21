const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const db      = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// POST /api/auth/login
// Corps : { code, mdp }  OU  { login, mdp, isAdmin: true }
router.post('/login', async (req, res) => {
  const { code, login, mdp, isAdmin } = req.body;

  if (!mdp) return res.status(400).json({ error: 'Mot de passe requis' });

  try {
    // ── Connexion admin ───────────────────────────────────
    if (isAdmin || login) {
      const { rows } = await db.query(
        'SELECT * FROM admin_users WHERE login = $1 LIMIT 1',
        [login || code]
      );
      if (!rows.length) return res.status(401).json({ error: 'Identifiants incorrects' });

      const ok = await bcrypt.compare(mdp, rows[0].mdp_hash);
      if (!ok) return res.status(401).json({ error: 'Identifiants incorrects' });

      const token = jwt.sign(
        { id: rows[0].id, role: 'admin', login: rows[0].login },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
      );

      await db.query(
        "INSERT INTO audit_log (action, ref_id, detail) VALUES ($1,$2,$3)",
        ['Connexion admin', rows[0].login, 'Panneau d\'administration']
      );

      return res.json({ token, role: 'admin', login: rows[0].login });
    }

    // ── Connexion utilisateur (code MDP) ─────────────────
    if (!code) return res.status(400).json({ error: 'Code requis' });

    const { rows } = await db.query(
      'SELECT * FROM users WHERE code = $1 AND actif = TRUE LIMIT 1',
      [code.toUpperCase()]
    );
    if (!rows.length) return res.status(401).json({ error: 'Code incorrect ou accès désactivé' });

    const ok = await bcrypt.compare(mdp, rows[0].mdp_hash);
    if (!ok) return res.status(401).json({ error: 'Mot de passe incorrect' });

    const payload = {
      id:          rows[0].id,
      code:        rows[0].code,
      role:        'user',
      pole:        rows[0].pole,
      page:        rows[0].page,
      accessLevel: rows[0].access_level,
      flux:        rows[0].flux,
      label:       rows[0].label,
    };

    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    });

    await db.query(
      "INSERT INTO audit_log (action, ref_id, detail, user_code) VALUES ($1,$2,$3,$4)",
      ['Connexion', rows[0].code, rows[0].label, rows[0].code]
    );

    return res.json({ token, ...payload });

  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// GET /api/auth/me — profil du token courant
router.get('/me', requireAuth, (req, res) => {
  res.json(req.user);
});

// POST /api/auth/change-password — changer son propre mot de passe
router.post('/change-password', requireAuth, async (req, res) => {
  const { currentMdp, newMdp } = req.body;
  if (!currentMdp || !newMdp) return res.status(400).json({ error: 'Champs requis' });
  if (newMdp.length < 4)      return res.status(400).json({ error: 'Mot de passe trop court (min 4 car.)' });

  try {
    const table = req.user.role === 'admin' ? 'admin_users' : 'users';
    const col   = req.user.role === 'admin' ? 'login' : 'code';
    const ident = req.user.role === 'admin' ? req.user.login : req.user.code;

    const { rows } = await db.query(`SELECT mdp_hash FROM ${table} WHERE ${col} = $1`, [ident]);
    if (!rows.length) return res.status(404).json({ error: 'Utilisateur introuvable' });

    const ok = await bcrypt.compare(currentMdp, rows[0].mdp_hash);
    if (!ok) return res.status(401).json({ error: 'Mot de passe actuel incorrect' });

    const hash = await bcrypt.hash(newMdp, 10);
    await db.query(`UPDATE ${table} SET mdp_hash = $1 WHERE ${col} = $2`, [hash, ident]);

    res.json({ message: 'Mot de passe modifié' });
  } catch (err) {
    console.error('Change-password error:', err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
