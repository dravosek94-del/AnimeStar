const Database = require("better-sqlite3");
const fs = require("node:fs");
const path = require("node:path");

const dbFile = process.env.DATABASE_FILE || "./data/animestar.sqlite";
fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','root')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','blocked')),
  vip_until TEXT,
  vip_permanent INTEGER NOT NULL DEFAULT 0,
  interface_language TEXT NOT NULL DEFAULT 'ru',
  audio_language TEXT NOT NULL DEFAULT 'ru',
  subtitle_language TEXT NOT NULL DEFAULT 'ru',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id),
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
CREATE TABLE IF NOT EXISTS catalog_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anilist_id INTEGER,
  title TEXT NOT NULL,
  synopsis TEXT,
  cover_url TEXT,
  genres_json TEXT NOT NULL DEFAULT '[]',
  source_url TEXT NOT NULL,
  source_host TEXT NOT NULL,
  allowed_countries_json TEXT NOT NULL DEFAULT '[]',
  audio_languages_json TEXT NOT NULL DEFAULT '[]',
  subtitle_languages_json TEXT NOT NULL DEFAULT '[]',
  max_resolution INTEGER NOT NULL DEFAULT 480,
  early_access INTEGER NOT NULL DEFAULT 0,
  public_release_at TEXT,
  rights_confirmed INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catalog_item_id INTEGER NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_comments_item_created ON comments(catalog_item_id, created_at DESC);
CREATE TABLE IF NOT EXISTS payment_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,
  provider_payment_id TEXT UNIQUE,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  plan_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);
`);
// Lightweight forward-compatible migrations for existing local databases.
const catalogColumns = db.prepare("PRAGMA table_info(catalog_items)").all().map(c => c.name);
for (const [name, ddl] of [
  ["early_access", "ALTER TABLE catalog_items ADD COLUMN early_access INTEGER NOT NULL DEFAULT 0"],
  ["public_release_at", "ALTER TABLE catalog_items ADD COLUMN public_release_at TEXT"]
]) {
  if (!catalogColumns.includes(name)) db.exec(ddl);
}
const columns = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
for (const [name, ddl] of [
  ["interface_language", "ALTER TABLE users ADD COLUMN interface_language TEXT NOT NULL DEFAULT 'ru'"],
  ["audio_language", "ALTER TABLE users ADD COLUMN audio_language TEXT NOT NULL DEFAULT 'ru'"],
  ["subtitle_language", "ALTER TABLE users ADD COLUMN subtitle_language TEXT NOT NULL DEFAULT 'ru'"]
]) {
  if (!columns.includes(name)) db.exec(ddl);
}
module.exports = db;
