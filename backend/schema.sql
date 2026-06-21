-- ══════════════════════════════════════════════════════════
-- NAWFAL — Schéma PostgreSQL
-- Plan d'action Escalation & SQCDP
-- ══════════════════════════════════════════════════════════

-- Nettoyer si re-exécution
DROP TABLE IF EXISTS sqcdp_daily       CASCADE;
DROP TABLE IF EXISTS sqcdp_indicators  CASCADE;
DROP TABLE IF EXISTS audit_log         CASCADE;
DROP TABLE IF EXISTS escalation_history CASCADE;
DROP TABLE IF EXISTS escalations       CASCADE;
DROP TABLE IF EXISTS users             CASCADE;
DROP TABLE IF EXISTS admin_users       CASCADE;
DROP TABLE IF EXISTS config            CASCADE;

-- ── Admin (compte unique panneau d'admin) ──────────────────
CREATE TABLE admin_users (
  id         SERIAL PRIMARY KEY,
  login      VARCHAR(50) UNIQUE NOT NULL,
  mdp_hash   VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Utilisateurs / codes d'accès (MDP_CONFIG) ─────────────
-- Chaque code du MDP_CONFIG devient une ligne ici
CREATE TABLE users (
  id           SERIAL PRIMARY KEY,
  code         VARCHAR(20) UNIQUE NOT NULL,  -- ex: 'SUPPLY', 'LP2', 'LP1A'
  mdp_hash     VARCHAR(255) NOT NULL,
  pole         VARCHAR(10),                   -- 'LP','LC','LCA','LA','LIE','DASH'
  page         VARCHAR(30),                   -- 'PP2','LC-PP2','PP0-AVAL-1', etc.
  access_level VARCHAR(5) NOT NULL,           -- 'PP0','PP1','PP2','PP3'
  flux         VARCHAR(20),                   -- 'AVAL','AMONT','GD','CA', etc.
  label        VARCHAR(120),
  actif        BOOLEAN DEFAULT TRUE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ── Escalades ─────────────────────────────────────────────
CREATE TABLE escalations (
  id              VARCHAR(20) PRIMARY KEY,    -- 'ESC-001'
  pole            VARCHAR(10) NOT NULL,
  page            VARCHAR(30) NOT NULL,
  flux            VARCHAR(20),
  level           VARCHAR(5) NOT NULL,        -- 'PP0','PP1','PP2','PP3'
  crit            CHAR(1),                    -- 'A','B','C','D'
  problem         TEXT NOT NULL,
  of_ref          VARCHAR(80),                -- OF / référence article
  impact          TEXT,
  cause           TEXT,
  action          TEXT,
  resp            VARCHAR(150),
  due_date        DATE,
  status          VARCHAR(20) DEFAULT 'Ouvert', -- 'Ouvert','Escalade','Cloture','AVerifier','Annule'
  to_label        VARCHAR(120),               -- libellé du niveau suivant
  parent_id       VARCHAR(20) REFERENCES escalations(id) ON DELETE SET NULL,
  level_start     DATE,
  level_start_ts  TIMESTAMPTZ,
  created_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  updated_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by      INT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_esc_pole    ON escalations(pole);
CREATE INDEX idx_esc_page    ON escalations(page);
CREATE INDEX idx_esc_status  ON escalations(status);
CREATE INDEX idx_esc_level   ON escalations(level);
CREATE INDEX idx_esc_parent  ON escalations(parent_id);

-- ── Historique des escalades ──────────────────────────────
CREATE TABLE escalation_history (
  id            SERIAL PRIMARY KEY,
  escalation_id VARCHAR(20) NOT NULL REFERENCES escalations(id) ON DELETE CASCADE,
  action        VARCHAR(80) NOT NULL,   -- 'Créé','MAJ','Escalade','Clôture','AVerifier'
  detail        TEXT,
  user_code     VARCHAR(20),
  happened_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_esh_esc ON escalation_history(escalation_id);

-- ── Journal d'audit (ppEsc_AUDIT_V18) ────────────────────
CREATE TABLE audit_log (
  id          SERIAL PRIMARY KEY,
  action      VARCHAR(100) NOT NULL,
  ref_id      VARCHAR(30),              -- id de l'escalade ou code utilisateur
  detail      TEXT,
  user_code   VARCHAR(20),
  ip          VARCHAR(45),
  happened_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_audit_happened ON audit_log(happened_at DESC);

-- ── Indicateurs SQCDP ─────────────────────────────────────
CREATE TABLE sqcdp_indicators (
  id          VARCHAR(60) PRIMARY KEY,  -- 'IND-1718...'
  name        VARCHAR(100) NOT NULL,
  unit        VARCHAR(30) NOT NULL,
  cat         CHAR(1) NOT NULL CHECK (cat IN ('S','Q','C','D','P')),
  pole        VARCHAR(10) DEFAULT 'ALL',
  page        VARCHAR(30) DEFAULT 'ALL',
  target      VARCHAR(50),
  direction   VARCHAR(10) DEFAULT 'none' CHECK (direction IN ('none','up','down')),
  ordre       INT DEFAULT 0,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_ind_pole_page ON sqcdp_indicators(pole, page);

-- ── Saisies journalières SQCDP ────────────────────────────
CREATE TABLE sqcdp_daily (
  id           SERIAL PRIMARY KEY,
  indicator_id VARCHAR(60) NOT NULL REFERENCES sqcdp_indicators(id) ON DELETE CASCADE,
  pole         VARCHAR(10) NOT NULL,
  page         VARCHAR(30) NOT NULL,
  date         DATE NOT NULL,
  value        VARCHAR(100),
  updated_by   INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(indicator_id, pole, page, date)
);

CREATE INDEX idx_daily_pole_page_date ON sqcdp_daily(pole, page, date);

-- ── Configuration globale (SLA, paramètres) ───────────────
CREATE TABLE config (
  key        VARCHAR(60) PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Trigger updated_at automatique ───────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_esc_updated
  BEFORE UPDATE ON escalations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_daily_updated
  BEFORE UPDATE ON sqcdp_daily
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_config_updated
  BEFORE UPDATE ON config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
