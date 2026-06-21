const express = require('express');
const db = require('../db');
const { requireAuth, requireLevel } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// ── Helpers ────────────────────────────────────────────────
function today() { return new Date().toISOString().slice(0, 10); }

async function logAudit(action, refId, detail, userCode) {
  await db.query(
    'INSERT INTO audit_log (action, ref_id, detail, user_code) VALUES ($1,$2,$3,$4)',
    [action, refId || '', detail || '', userCode || '']
  );
}

async function addHistory(client, escalationId, action, detail, userCode) {
  await client.query(
    'INSERT INTO escalation_history (escalation_id, action, detail, user_code) VALUES ($1,$2,$3,$4)',
    [escalationId, action, detail || '', userCode || '']
  );
}

// Vérifie si l'utilisateur peut voir/éditer une escalade selon son niveau
function canSee(user, row) {
  if (user.role === 'admin') return true;
  const lvl = user.accessLevel;
  if (lvl === 'PP3') return true;
  if (lvl === 'PP2') {
    if (user.pole === row.pole) return true;
    if (user.pole === 'LP' && !['LC','LCA','LA','LIE'].includes(row.pole)) return true;
    return false;
  }
  if (lvl === 'PP1') {
    return row.page === user.page || row.pole === user.pole;
  }
  if (lvl === 'PP0') return row.page === user.page;
  return false;
}

function canEdit(user, row) {
  if (user.role === 'admin') return true;
  const lvl = user.accessLevel;
  if (lvl === 'PP3') return true;
  if (lvl === 'PP2') return row.pole === user.pole || (user.pole === 'LP' && !['LC','LCA','LA','LIE'].includes(row.pole));
  if (lvl === 'PP1') return row.page === user.page;
  if (lvl === 'PP0') return row.page === user.page && row.level === 'PP0';
  return false;
}

// ── GET /api/escalations ──────────────────────────────────
// Query params : pole, page, level, status, search
router.get('/', async (req, res) => {
  const { pole, page, level, status, search } = req.query;
  try {
    let where = ['1=1'];
    let vals  = [];
    let i = 1;

    if (pole)   { where.push(`pole = $${i++}`);   vals.push(pole); }
    if (page)   { where.push(`page = $${i++}`);   vals.push(page); }
    if (level)  { where.push(`level = $${i++}`);  vals.push(level); }
    if (status) { where.push(`status = $${i++}`); vals.push(status); }
    if (search) {
      where.push(`(problem ILIKE $${i} OR of_ref ILIKE $${i} OR resp ILIKE $${i})`);
      vals.push(`%${search}%`); i++;
    }

    const sql = `SELECT * FROM escalations WHERE ${where.join(' AND ')} ORDER BY created_at DESC`;
    const { rows } = await db.query(sql, vals);

    const filtered = rows.filter(r => canSee(req.user, r));
    res.json(filtered);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── GET /api/escalations/:id ──────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM escalations WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    if (!canSee(req.user, rows[0])) return res.status(403).json({ error: 'Accès refusé' });

    const { rows: hist } = await db.query(
      'SELECT * FROM escalation_history WHERE escalation_id = $1 ORDER BY happened_at ASC',
      [req.params.id]
    );
    res.json({ ...rows[0], history: hist });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── POST /api/escalations — Créer ────────────────────────
router.post('/', async (req, res) => {
  const u = req.user;
  if (!u.accessLevel && u.role !== 'admin')
    return res.status(403).json({ error: 'Non autorisé' });

  const {
    pole, page, flux, level, crit, problem, of_ref,
    impact, cause, action, resp, due_date, to_label,
    level_start, level_start_ts
  } = req.body;

  if (!problem) return res.status(400).json({ error: 'Problème requis' });
  if (!pole || !page) return res.status(400).json({ error: 'Pôle et page requis' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Générer l'id ESC-XXX
    const { rows: last } = await client.query(
      "SELECT id FROM escalations WHERE id LIKE 'ESC-%' ORDER BY id DESC LIMIT 1"
    );
    let nextNum = 1;
    if (last.length) {
      const lastNum = parseInt(last[0].id.replace('ESC-', ''), 10);
      nextNum = lastNum + 1;
    }
    const id = 'ESC-' + String(nextNum).padStart(3, '0');
    const t = today();

    await client.query(
      `INSERT INTO escalations
        (id, pole, page, flux, level, crit, problem, of_ref, impact, cause, action,
         resp, due_date, status, to_label, level_start, level_start_ts,
         created_date, updated_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Ouvert',$14,$15,$16,$17,$17,$18)`,
      [id, pole, page, flux||null, level||'PP0', crit||'B', problem, of_ref||null,
       impact||null, cause||null, action||null, resp||null, due_date||t,
       to_label||null, level_start||t, level_start_ts||new Date().toISOString(),
       t, u.id||null]
    );

    await addHistory(client, id, 'Créé', `Créé en ${page} le ${t}`, u.code || 'admin');
    await client.query('COMMIT');

    await logAudit('Création', id, `${pole} — ${page}`, u.code || 'admin');

    const { rows } = await db.query('SELECT * FROM escalations WHERE id = $1', [id]);
    res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// ── PUT /api/escalations/:id — Mettre à jour ─────────────
router.put('/:id', async (req, res) => {
  try {
    const { rows: existing } = await db.query(
      'SELECT * FROM escalations WHERE id = $1', [req.params.id]
    );
    if (!existing.length) return res.status(404).json({ error: 'Introuvable' });
    if (!canEdit(req.user, existing[0]))
      return res.status(403).json({ error: 'Non autorisé' });

    const allowed = ['crit','problem','of_ref','impact','cause','action','resp','due_date','to_label','status'];
    const updates = [];
    const vals    = [];
    let i = 1;

    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        updates.push(`${key} = $${i++}`);
        vals.push(req.body[key]);
      }
    }
    if (!updates.length) return res.status(400).json({ error: 'Aucun champ modifiable fourni' });

    updates.push(`updated_date = $${i++}`);
    vals.push(today());
    vals.push(req.params.id);

    await db.query(
      `UPDATE escalations SET ${updates.join(', ')} WHERE id = $${i}`,
      vals
    );

    const client = await db.pool.connect();
    try {
      await addHistory(client, req.params.id, 'MAJ', 'Mise à jour le ' + today(), req.user.code || 'admin');
    } finally { client.release(); }

    await logAudit('MAJ', req.params.id, '', req.user.code || 'admin');

    const { rows } = await db.query('SELECT * FROM escalations WHERE id = $1', [req.params.id]);
    res.json(rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── POST /api/escalations/:id/escalate — Escalader ───────
router.post('/:id/escalate', async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { rows } = await client.query('SELECT * FROM escalations WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    const r = rows[0];

    if (!canEdit(req.user, r))
      return res.status(403).json({ error: 'Non autorisé' });
    if (r.status === 'Cloture')
      return res.status(400).json({ error: 'Impossible d\'escalader une ligne clôturée' });

    const { nextPage, nextLabel, newLevel } = req.body;
    if (!nextPage) return res.status(400).json({ error: 'nextPage requis' });

    const t = today();

    await client.query('BEGIN');

    // Mettre à jour la ligne source
    await client.query(
      `UPDATE escalations SET status='Escalade', updated_date=$1, to_label=$2 WHERE id=$3`,
      [t, nextLabel || '', r.id]
    );
    await addHistory(client, r.id, 'Escalade', `→ ${nextLabel || nextPage} le ${t}`, req.user.code || 'admin');

    // Créer la copie au niveau supérieur
    const copyId = r.id + '-' + nextPage.replace(/-/g, '');
    const { rows: existing } = await client.query('SELECT id FROM escalations WHERE id=$1', [copyId]);

    if (!existing.length) {
      await client.query(
        `INSERT INTO escalations
          (id, pole, page, flux, level, crit, problem, of_ref, impact, cause, action,
           resp, due_date, status, to_label, parent_id, level_start, level_start_ts,
           created_date, updated_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Ouvert',$14,$15,$16,$17,$18,$18)`,
        [copyId, r.pole, nextPage, r.flux, newLevel || r.level,
         r.crit, r.problem, r.of_ref, r.impact, r.cause, r.action,
         r.resp, r.due_date, nextLabel || null, r.id, t, new Date().toISOString(), t]
      );
      await addHistory(client, copyId, 'Créé', `Copie escaladée depuis ${r.page} le ${t}`, req.user.code || 'admin');
    }

    await client.query('COMMIT');
    await logAudit('Escalade', r.id, `→ ${nextLabel}`, req.user.code || 'admin');

    res.json({ message: 'Escalade effectuée', copyId });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// ── POST /api/escalations/:id/close — Clôturer ───────────
router.post('/:id/close', async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { rows } = await client.query('SELECT * FROM escalations WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Introuvable' });
    const r = rows[0];

    if (!canEdit(req.user, r)) return res.status(403).json({ error: 'Non autorisé' });

    const t = today();
    const levelOrder = { PP0: 0, PP1: 1, PP2: 2, PP3: 3 };

    await client.query('BEGIN');

    await client.query(
      `UPDATE escalations SET status='Cloture', updated_date=$1 WHERE id=$2`,
      [t, r.id]
    );
    await addHistory(client, r.id, 'Clôture', `Clôturé le ${t}`, req.user.code || 'admin');

    // Passer les copies supérieures en AVerifier
    const rootId = r.id.split('-').slice(0, 2).join('-');
    const { rows: copies } = await client.query(
      `SELECT * FROM escalations WHERE (id LIKE $1 OR parent_id = $2) AND id != $3`,
      [`${rootId}%`, r.id, r.id]
    );
    for (const copy of copies) {
      if ((levelOrder[copy.level] ?? 0) > (levelOrder[r.level] ?? 0)
          && !['Cloture','Annule'].includes(copy.status)) {
        await client.query(
          `UPDATE escalations SET status='AVerifier', updated_date=$1 WHERE id=$2`,
          [t, copy.id]
        );
        await addHistory(client, copy.id, 'AVerifier',
          `⚠️ Clôturé en ${r.page} le ${t} — en attente confirmation`, req.user.code || 'admin');
      }
    }

    await client.query('COMMIT');
    await logAudit('Clôture', r.id, `Clôturé en ${r.page}`, req.user.code || 'admin');

    res.json({ message: 'Clôture effectuée' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// ── DELETE /api/escalations — Supprimer (admin ou mdp AYA) ─
router.delete('/', requireLevel('PP2'), async (req, res) => {
  const { ids, deletePwd } = req.body;
  if (!Array.isArray(ids) || !ids.length)
    return res.status(400).json({ error: 'ids requis' });

  // Vérifier le mot de passe de suppression stocké en config
  const { rows: cfg } = await db.query(
    "SELECT value FROM config WHERE key = 'delete_password'"
  );
  const expectedPwd = cfg.length ? cfg[0].value.replace(/"/g, '') : 'AYA';
  if (deletePwd !== expectedPwd)
    return res.status(403).json({ error: 'Mot de passe de suppression incorrect' });

  try {
    const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
    await db.query(`DELETE FROM escalations WHERE id IN (${placeholders})`, ids);
    await logAudit('Suppression', ids.join(','), `${ids.length} ligne(s)`, req.user.code || 'admin');
    res.json({ message: `${ids.length} supprimé(s)` });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── GET /api/escalations/:id/history ─────────────────────
router.get('/:id/history', async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT * FROM escalation_history WHERE escalation_id=$1 ORDER BY happened_at ASC',
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
