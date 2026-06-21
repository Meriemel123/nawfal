const express = require('express');
const db = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// ── GET /api/sqcdp/indicators ─────────────────────────────
// Query params : pole, page, cat
router.get('/indicators', async (req, res) => {
  const { pole, page, cat } = req.query;
  try {
    let where = ['1=1'];
    let vals  = [];
    let i = 1;

    // Filtrer : retourner ALL + les indicateurs du pôle/page demandé
    if (pole && pole !== 'ALL') {
      where.push(`(pole = 'ALL' OR pole = $${i++})`);
      vals.push(pole);
    }
    if (page && page !== 'ALL') {
      where.push(`(page = 'ALL' OR page = $${i++})`);
      vals.push(page);
    }
    if (cat) {
      where.push(`cat = $${i++}`);
      vals.push(cat);
    }

    const { rows } = await db.query(
      `SELECT * FROM sqcdp_indicators WHERE ${where.join(' AND ')} ORDER BY ordre, created_at`,
      vals
    );
    res.json(rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── POST /api/sqcdp/indicators ────────────────────────────
router.post('/indicators', requireAdmin, async (req, res) => {
  const { name, unit, cat, pole, page, target, direction } = req.body;
  if (!name || !unit || !cat) return res.status(400).json({ error: 'name, unit, cat requis' });
  if (!['S','Q','C','D','P'].includes(cat)) return res.status(400).json({ error: 'cat invalide' });

  try {
    const id = 'IND-' + Date.now();
    const { rows } = await db.query(
      `INSERT INTO sqcdp_indicators (id, name, unit, cat, pole, page, target, direction)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [id, name.trim(), unit.trim(), cat,
       pole || 'ALL', page || 'ALL',
       target || null, target ? (direction || 'none') : 'none']
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── PUT /api/sqcdp/indicators/:id ────────────────────────
router.put('/indicators/:id', requireAdmin, async (req, res) => {
  const allowed = ['name','unit','cat','pole','page','target','direction','ordre'];
  const updates = [];
  const vals    = [];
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
      `UPDATE sqcdp_indicators SET ${updates.join(', ')} WHERE id = $${i} RETURNING *`,
      vals
    );
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── DELETE /api/sqcdp/indicators/:id ─────────────────────
router.delete('/indicators/:id', requireAdmin, async (req, res) => {
  try {
    const { rowCount } = await db.query(
      'DELETE FROM sqcdp_indicators WHERE id = $1', [req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Introuvable' });
    res.json({ message: 'Supprimé' });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── GET /api/sqcdp/daily ──────────────────────────────────
// Query params : pole, page, date  (requis)
// Retourne { indicatorId: value, ... }  — même format que localStorage
router.get('/daily', async (req, res) => {
  const { pole, page, date } = req.query;
  if (!pole || !page || !date) return res.status(400).json({ error: 'pole, page, date requis' });

  try {
    const { rows } = await db.query(
      `SELECT indicator_id, value FROM sqcdp_daily
       WHERE pole = $1 AND page = $2 AND date = $3`,
      [pole, page, date]
    );
    const result = {};
    rows.forEach(r => { if (r.value !== null) result[r.indicator_id] = r.value; });
    res.json(result);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── GET /api/sqcdp/daily/range ────────────────────────────
// Récupérer les données sur une période (pour le calendrier 30 jours)
// Query params : pole, page, from, to
router.get('/daily/range', async (req, res) => {
  const { pole, page, from, to } = req.query;
  if (!pole || !page || !from || !to) return res.status(400).json({ error: 'pole, page, from, to requis' });

  try {
    const { rows } = await db.query(
      `SELECT date, indicator_id, value FROM sqcdp_daily
       WHERE pole = $1 AND page = $2 AND date BETWEEN $3 AND $4
       ORDER BY date`,
      [pole, page, from, to]
    );
    // Grouper par date : { '2026-06-01': { 'IND-123': '5', ... }, ... }
    const result = {};
    rows.forEach(r => {
      const d = r.date.toISOString().slice(0, 10);
      if (!result[d]) result[d] = {};
      if (r.value !== null) result[d][r.indicator_id] = r.value;
    });
    res.json(result);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── POST /api/sqcdp/daily — Sauvegarder (upsert) ─────────
// Corps : { pole, page, date, data: { indicatorId: value, ... } }
router.post('/daily', async (req, res) => {
  const { pole, page, date, data } = req.body;
  if (!pole || !page || !date || !data)
    return res.status(400).json({ error: 'pole, page, date, data requis' });

  const userId = req.user.id || null;

  try {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');

      for (const [indicatorId, value] of Object.entries(data)) {
        if (value === '' || value === null || value === undefined) {
          // Valeur vide → supprimer la ligne si elle existe
          await client.query(
            'DELETE FROM sqcdp_daily WHERE indicator_id=$1 AND pole=$2 AND page=$3 AND date=$4',
            [indicatorId, pole, page, date]
          );
        } else {
          await client.query(
            `INSERT INTO sqcdp_daily (indicator_id, pole, page, date, value, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (indicator_id, pole, page, date)
             DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
            [indicatorId, pole, page, date, String(value), userId]
          );
        }
      }

      await client.query('COMMIT');
      res.json({ message: 'Sauvegardé' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
