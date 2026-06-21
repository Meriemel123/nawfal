/**
 * init-db.js — Initialise la base de données
 * Usage : node scripts/init-db.js
 *
 * Ce script :
 *  1. Crée toutes les tables (schema.sql)
 *  2. Crée le compte admin (login=admin, mdp=1996718admin)
 *  3. Insère tous les utilisateurs du MDP_CONFIG avec mdp = leur code
 *  4. Insère la config SLA par défaut
 */

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs     = require('fs');
const path   = require('path');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : new Pool({
      host:     process.env.DB_HOST     || 'localhost',
      port:     parseInt(process.env.DB_PORT || '5432'),
      database: process.env.DB_NAME     || 'nawfal_db',
      user:     process.env.DB_USER     || 'postgres',
      password: process.env.DB_PASSWORD || '',
    });

// Tous les utilisateurs du MDP_CONFIG — mot de passe initial = code
const MDP_CONFIG = {
  SUPPLY:  {pole:'DASH', page:'DASH',        accessLevel:'PP3', flux:null,    label:'🔴 PP3 Supply — Accès total'},
  LP2:     {pole:'LP',   page:'PP2',          accessLevel:'PP2', flux:null,    label:'🏭 PP2 — Logistique Physique'},
  LP1A:    {pole:'LP',   page:'PP1-AVAL',     accessLevel:'PP1', flux:'AVAL',  label:'📦 PP1 Flux Aval — LP'},
  LP1M:    {pole:'LP',   page:'PP1-AMONT',    accessLevel:'PP1', flux:'AMONT', label:'🔼 PP1 Flux Amont — LP'},
  LP1P:    {pole:'LP',   page:'PP1-PLANIF',   accessLevel:'PP1', flux:'PLANIF',label:'📅 PP1 Planification — LP'},
  LP0A1:   {pole:'LP',   page:'PP0-AVAL-1',   accessLevel:'PP0', flux:'AVAL',  label:'📦 PP0 Équipe 1 — Flux Aval'},
  LP0A2:   {pole:'LP',   page:'PP0-AVAL-2',   accessLevel:'PP0', flux:'AVAL',  label:'📦 PP0 Équipe 2 — Flux Aval'},
  LP0A3:   {pole:'LP',   page:'PP0-AVAL-3',   accessLevel:'PP0', flux:'AVAL',  label:'📦 PP0 Équipe 3 — Flux Aval'},
  LP0A4:   {pole:'LP',   page:'PP0-AVAL-4',   accessLevel:'PP0', flux:'AVAL',  label:'📦 PP0 Équipe 4 — Flux Aval'},
  LP0A5:   {pole:'LP',   page:'PP0-AVAL-5',   accessLevel:'PP0', flux:'AVAL',  label:'📦 PP0 Équipe 5 — Flux Aval'},
  LP0M1:   {pole:'LP',   page:'PP0-AMONT-1',  accessLevel:'PP0', flux:'AMONT', label:'🔼 PP0 Équipe 1 — Flux Amont'},
  LP0M2:   {pole:'LP',   page:'PP0-AMONT-2',  accessLevel:'PP0', flux:'AMONT', label:'🔼 PP0 Équipe 2 — Flux Amont'},
  LP0M3:   {pole:'LP',   page:'PP0-AMONT-3',  accessLevel:'PP0', flux:'AMONT', label:'🔼 PP0 Équipe 3 — Flux Amont'},
  LP0P1:   {pole:'LP',   page:'PP0-PLANIF-1', accessLevel:'PP0', flux:'PLANIF',label:'📅 PP0 Équipe 1 — Planification'},
  LP0P2:   {pole:'LP',   page:'PP0-PLANIF-2', accessLevel:'PP0', flux:'PLANIF',label:'📅 PP0 Équipe 2 — Planification'},
  LC2:     {pole:'LC',   page:'LC-PP2',       accessLevel:'PP2', flux:null,    label:'🏢 PP2 — Logistique Centrale'},
  LC1G:    {pole:'LC',   page:'LC-PP1-GD',    accessLevel:'PP1', flux:'GD',    label:'📊 PP1 Gestion de la demande — LC'},
  LC1B:    {pole:'LC',   page:'LC-PP1-BFR',   accessLevel:'PP1', flux:'BFR',   label:'📈 PP1 BFR — LC'},
  LC1D:    {pole:'LC',   page:'LC-PP1-DA',    accessLevel:'PP1', flux:'DA',    label:'🔢 PP1 Data Analyste — LC'},
  LCA2:    {pole:'LCA',  page:'LCA-PP2',      accessLevel:'PP2', flux:null,    label:"🤝 PP2 — Logistique Chargés d'affaires"},
  LCA1CA:  {pole:'LCA',  page:'LCA-PP1-CA',   accessLevel:'PP1', flux:'CA',    label:"💼 PP1 Chargés d'affaires — LCA"},
  LCA1ADV: {pole:'LCA',  page:'LCA-PP1-ADV',  accessLevel:'PP1', flux:'ADV',   label:'📋 PP1 ADV — LCA'},
  LA2:     {pole:'LA',   page:'LA-PP2',       accessLevel:'PP2', flux:null,    label:'🏬 PP2 — Logistique Approvisionnement'},
  LA1APP:  {pole:'LA',   page:'LA-PP1-APP',   accessLevel:'PP1', flux:'APP',   label:'📦 PP1 Approvisionnement — LA'},
  LIE2:    {pole:'LIE',  page:'LIE-PP2',      accessLevel:'PP2', flux:null,    label:'🌍 PP2 — Logistique Import/Export'},
  LIE1IMP: {pole:'LIE',  page:'LIE-PP1-IMP',  accessLevel:'PP1', flux:'IMP',   label:'🚢 PP1 Import — LIE'},
  LIE1EXP: {pole:'LIE',  page:'LIE-PP1-EXP',  accessLevel:'PP1', flux:'EXP',   label:'✈️ PP1 Export — LIE'},
};

async function main() {
  const client = await pool.connect();
  try {
    console.log('📦 Connexion PostgreSQL OK');

    // 1. Exécuter schema.sql
    const schema = fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8');
    await client.query(schema);
    console.log('✅ Tables créées');

    // 2. Admin
    const adminHash = await bcrypt.hash('1996718admin', 10);
    await client.query(
      `INSERT INTO admin_users (login, mdp_hash)
       VALUES ('admin', $1)
       ON CONFLICT (login) DO UPDATE SET mdp_hash = EXCLUDED.mdp_hash`,
      [adminHash]
    );
    console.log('✅ Admin créé (login=admin, mdp=1996718admin)');

    // 3. Utilisateurs MDP_CONFIG — mdp initial = leur propre code (ex: mdp 'SUPPLY')
    for (const [code, cfg] of Object.entries(MDP_CONFIG)) {
      const hash = await bcrypt.hash(code, 10);
      await client.query(
        `INSERT INTO users (code, mdp_hash, pole, page, access_level, flux, label)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (code) DO UPDATE SET
           mdp_hash=EXCLUDED.mdp_hash, pole=EXCLUDED.pole, page=EXCLUDED.page,
           access_level=EXCLUDED.access_level, flux=EXCLUDED.flux, label=EXCLUDED.label`,
        [code, hash, cfg.pole, cfg.page, cfg.accessLevel, cfg.flux, cfg.label]
      );
      process.stdout.write('.');
    }
    console.log(`\n✅ ${Object.keys(MDP_CONFIG).length} utilisateurs créés`);

    // 4. Config SLA par défaut
    await client.query(
      `INSERT INTO config (key, value) VALUES ('sla_defaults', $1)
       ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify({
        PP0: {label:'PP0 — Saisie terrain', days:5, next:'PP1',             color:'#0d47a1'},
        PP1: {label:'PP1 — Traitement',     days:3, next:'PP2',             color:'#283593'},
        PP2: {label:'PP2 — Consolidation',  days:2, next:'PP3 Supply Chain',color:'#e65100'},
      })]
    );

    // 5. Mot de passe de suppression
    await client.query(
      `INSERT INTO config (key, value) VALUES ('delete_password', '"AYA"')
       ON CONFLICT (key) DO NOTHING`
    );
    console.log('✅ Config SLA + delete_password insérée');

    console.log('\n🎉 Base de données initialisée avec succès !');
    console.log('   → Démarrer le serveur : npm run dev');
    console.log('   → Chaque utilisateur se connecte avec son CODE comme MDP initial');
    console.log('   → Exemple : code=LP0A1, mdp=LP0A1');

  } catch (err) {
    console.error('\n❌ Erreur :', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
