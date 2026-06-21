-- ══════════════════════════════════════════════════════════
-- SEED — Données initiales
-- Mots de passe hachés avec bcrypt (rounds=10)
-- Les mots de passe en clair sont les CODES eux-mêmes
-- ex: code='SUPPLY' → mot de passe initial = 'SUPPLY'
-- L'admin initial : login='admin' mdp='1996718admin'
-- ══════════════════════════════════════════════════════════
-- IMPORTANT : ce fichier est un template SQL.
-- Exécuter `node scripts/init-db.js` à la place pour
-- hacher les mots de passe correctement avec bcrypt.
-- Ce fichier montre la structure des données attendues.

-- Config SLA par défaut
INSERT INTO config (key, value) VALUES
  ('sla_defaults', '{
    "PP0": {"label": "PP0 — Saisie terrain", "days": 5, "next": "PP1",             "color": "#0d47a1"},
    "PP1": {"label": "PP1 — Traitement",     "days": 3, "next": "PP2",             "color": "#283593"},
    "PP2": {"label": "PP2 — Consolidation",  "days": 2, "next": "PP3 Supply Chain","color": "#e65100"}
  }'::jsonb)
ON CONFLICT (key) DO NOTHING;
