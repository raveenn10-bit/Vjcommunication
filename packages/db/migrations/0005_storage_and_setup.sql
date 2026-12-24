-- Files live here when no R2 bucket is connected. Each row holds up to 1 MB.
CREATE TABLE file_chunks (key TEXT NOT NULL, n INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY (key, n));
-- One-time links that let the owner choose their own username and password on a new system. Only the hash is stored.
CREATE TABLE setup_tokens (token_hash TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), role_id TEXT NOT NULL REFERENCES roles(id), expires_at TEXT NOT NULL, used_at TEXT);
CREATE TRIGGER setup_once BEFORE UPDATE ON setup_tokens BEGIN SELECT RAISE(ABORT, 'SETUP_USED') WHERE OLD.used_at IS NOT NULL OR EXISTS (SELECT 1 FROM user_business_roles WHERE role_id = OLD.role_id); END;
