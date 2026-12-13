-- @pulsegrid:no-transaction
-- PulseGrid Phase 2: TimescaleDB Time-Series Telemetry Layer

CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS telemetry_checks (
  checked_at TIMESTAMPTZ NOT NULL,
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  status_code INT,
  is_up BOOLEAN NOT NULL,
  dns_ms INT,
  tcp_ms INT,
  tls_ms INT,
  ttfb_ms INT,
  total_ms INT NOT NULL,
  error_code TEXT,
  error_message TEXT
);

SELECT create_hypertable(
  'telemetry_checks',
  by_range('checked_at', INTERVAL '1 day'),
  if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS telemetry_checks_monitor_checked_at_idx
  ON telemetry_checks (monitor_id, checked_at DESC);

CREATE INDEX IF NOT EXISTS telemetry_checks_monitor_region_checked_at_idx
  ON telemetry_checks (monitor_id, region, checked_at DESC);

CREATE MATERIALIZED VIEW IF NOT EXISTS telemetry_hourly_rollup
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
  time_bucket('1 hour', checked_at) AS bucket,
  monitor_id,
  region,
  COUNT(*)::BIGINT AS total_checks,
  SUM(CASE WHEN is_up THEN 1 ELSE 0 END)::BIGINT AS up_checks,
  AVG(total_ms)::DOUBLE PRECISION AS avg_total_ms,
  MIN(total_ms)::INT AS min_total_ms,
  MAX(total_ms)::INT AS max_total_ms
FROM telemetry_checks
GROUP BY monitor_id, region, time_bucket('1 hour', checked_at)
WITH NO DATA;

CREATE INDEX IF NOT EXISTS telemetry_hourly_rollup_monitor_region_bucket_idx
  ON telemetry_hourly_rollup (monitor_id, region, bucket DESC);

SELECT add_continuous_aggregate_policy(
  'telemetry_hourly_rollup',
  start_offset => INTERVAL '3 days',
  end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '15 minutes',
  if_not_exists => TRUE
);

SELECT add_retention_policy(
  'telemetry_checks',
  drop_after => INTERVAL '30 days',
  if_not_exists => TRUE
);
