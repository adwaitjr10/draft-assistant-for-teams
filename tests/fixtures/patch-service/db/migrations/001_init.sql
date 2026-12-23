-- Synthetic fixture schema for tests (no real data).
CREATE TABLE servers (
  id          SERIAL PRIMARY KEY,
  hostname    TEXT NOT NULL UNIQUE,
  environment TEXT NOT NULL CHECK (environment IN ('dev', 'uat', 'prod')),
  os_family   TEXT NOT NULL
);

CREATE TABLE patch_runs (
  id          SERIAL PRIMARY KEY,
  server_id   INTEGER NOT NULL REFERENCES servers(id),
  plan_id     TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('scheduled', 'running', 'succeeded', 'failed')),
  started_at  TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  reboot_done BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX patch_runs_server_status ON patch_runs (server_id, status);
