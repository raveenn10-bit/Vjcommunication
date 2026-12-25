-- A PIN opens the system only on a device where that person has already used their password. The device holds a random token; only its hash is kept here.
CREATE TABLE device_pins (
  device_hash TEXT NOT NULL, user_id TEXT NOT NULL, pin_hash TEXT NOT NULL, auth_version INTEGER NOT NULL, failed INTEGER NOT NULL DEFAULT 0 CHECK (failed BETWEEN 0 AND 5),
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (device_hash, user_id));
CREATE INDEX device_pins_user ON device_pins(user_id);
ALTER TABLE sessions ADD COLUMN via TEXT NOT NULL DEFAULT 'password';
