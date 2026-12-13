-- PulseGrid Phase 2: Relational Control-Plane Schema

DO $$
BEGIN
  CREATE TYPE incident_status AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE alert_channel_type AS ENUM ('WEBHOOK', 'DISCORD', 'SLACK');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS monitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET'
    CHECK (method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD')),
  headers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expected_status INT NOT NULL DEFAULT 200
    CHECK (expected_status BETWEEN 100 AND 599),
  interval_seconds INT NOT NULL DEFAULT 60
    CHECK (interval_seconds > 0),
  timeout_ms INT NOT NULL DEFAULT 10000
    CHECK (timeout_ms > 0),
  regions TEXT[] NOT NULL
    CHECK (cardinality(regions) > 0),
  failure_threshold INT NOT NULL DEFAULT 3
    CHECK (failure_threshold > 0),
  is_paused BOOLEAN NOT NULL DEFAULT FALSE,
  slug TEXT NOT NULL UNIQUE,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS monitors_user_id_idx
  ON monitors (user_id);

CREATE INDEX IF NOT EXISTS monitors_is_paused_idx
  ON monitors (is_paused);

CREATE TABLE IF NOT EXISTS incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  status incident_status NOT NULL DEFAULT 'OPEN',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  cause_summary TEXT NOT NULL,
  affected_regions TEXT[] NOT NULL
);

CREATE INDEX IF NOT EXISTS incidents_monitor_status_idx
  ON incidents (monitor_id, status);

CREATE INDEX IF NOT EXISTS incidents_monitor_started_at_idx
  ON incidents (monitor_id, started_at DESC);

CREATE TABLE IF NOT EXISTS alert_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type alert_channel_type NOT NULL,
  target_url TEXT NOT NULL,
  secret TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS alert_channels_user_id_idx
  ON alert_channels (user_id);

CREATE TABLE IF NOT EXISTS monitor_alerts (
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  alert_channel_id UUID NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
  CONSTRAINT monitor_alerts_pk PRIMARY KEY (monitor_id, alert_channel_id)
);

CREATE INDEX IF NOT EXISTS monitor_alerts_alert_channel_id_idx
  ON monitor_alerts (alert_channel_id);
