-- DayFlow Relay — Migration 004: Superuser Administration, System Telemetry & Usage Logging
-- Preserves FORCE ROW LEVEL SECURITY on all tenant tables (001/003).
-- Cross-tenant administrative reads/writes run through narrow SECURITY DEFINER helpers with pinned search_path.

-- 1. Extend accounts with admin lifecycle & activity tracking columns
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;

-- 2. Dedicated single-superuser credentials (separate from end-user passwordless accounts)
CREATE TABLE IF NOT EXISTS admin_credentials (
  username    TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Active & historical superuser sessions
CREATE TABLE IF NOT EXISTS admin_sessions (
  id           TEXT PRIMARY KEY,
  username     TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  ip_hash      TEXT,
  user_agent   TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS admin_sessions_active_ix
  ON admin_sessions(username, expires_at DESC) WHERE revoked_at IS NULL;

-- 4. Immutable superuser administration audit trail
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id             TEXT PRIMARY KEY,
  admin_username TEXT NOT NULL,
  session_id     TEXT,
  action         TEXT NOT NULL,
  target_type    TEXT,
  target_id      TEXT,
  details        JSONB NOT NULL DEFAULT '{}',
  ip_hash        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_ix ON admin_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_action_ix ON admin_audit_log(action, created_at DESC);

-- 5. Runtime system controls & governance settings
CREATE TABLE IF NOT EXISTS system_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL DEFAULT 'system'
);

-- 6. Server-side HTTP request & error telemetry logs
CREATE TABLE IF NOT EXISTS http_request_logs (
  id            TEXT PRIMARY KEY,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  service       TEXT NOT NULL DEFAULT 'relay',
  method        TEXT NOT NULL,
  route         TEXT NOT NULL,
  status_code   INTEGER NOT NULL,
  duration_ms   DOUBLE PRECISION NOT NULL,
  account_id    TEXT,
  device_id     TEXT,
  ip_hash       TEXT,
  user_agent    TEXT NOT NULL DEFAULT '',
  error_code    TEXT,
  error_message TEXT,
  req_bytes     INTEGER NOT NULL DEFAULT 0,
  res_bytes     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS http_request_logs_created_ix ON http_request_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS http_request_logs_account_ix ON http_request_logs(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS http_request_logs_status_ix ON http_request_logs(status_code, created_at DESC);
CREATE INDEX IF NOT EXISTS http_request_logs_route_ix ON http_request_logs(route, created_at DESC);

-- 7. Glance AI & neural TTS usage & latency metering
CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id           TEXT PRIMARY KEY,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  account_id   TEXT,
  device_id    TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('chat', 'stream', 'tts')),
  provider     TEXT NOT NULL,
  model        TEXT,
  status       TEXT NOT NULL CHECK (status IN ('ok', 'error', 'rate_limited', 'quota_exceeded')),
  duration_ms  DOUBLE PRECISION NOT NULL,
  input_chars  INTEGER NOT NULL DEFAULT 0,
  output_chars INTEGER NOT NULL DEFAULT 0,
  est_tokens   INTEGER NOT NULL DEFAULT 0,
  action_count INTEGER NOT NULL DEFAULT 0,
  error_code   TEXT
);
CREATE INDEX IF NOT EXISTS ai_usage_logs_created_ix ON ai_usage_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_logs_account_ix ON ai_usage_logs(account_id, created_at DESC);

-- 8. Client-side product usage telemetry beacons (privacy-preserving metadata only)
CREATE TABLE IF NOT EXISTS usage_events (
  id          TEXT PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  account_id  TEXT,
  session_key TEXT NOT NULL,
  device_id   TEXT,
  event_type  TEXT NOT NULL,
  surface     TEXT NOT NULL DEFAULT 'alpha',
  duration_ms DOUBLE PRECISION,
  metadata    JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS usage_events_created_ix ON usage_events(created_at DESC);
CREATE INDEX IF NOT EXISTS usage_events_account_ix ON usage_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS usage_events_type_ix ON usage_events(event_type, created_at DESC);

-- 9. Periodic infrastructure & performance snapshots
CREATE TABLE IF NOT EXISTS system_metrics_snapshots (
  id                  TEXT PRIMARY KEY,
  captured_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cpu_load_1m         DOUBLE PRECISION NOT NULL DEFAULT 0,
  mem_rss_mb          DOUBLE PRECISION NOT NULL DEFAULT 0,
  mem_heap_used_mb    DOUBLE PRECISION NOT NULL DEFAULT 0,
  mem_heap_total_mb   DOUBLE PRECISION NOT NULL DEFAULT 0,
  event_loop_lag_ms   DOUBLE PRECISION NOT NULL DEFAULT 0,
  pg_active_conns     INTEGER NOT NULL DEFAULT 0,
  pg_db_size_bytes    BIGINT NOT NULL DEFAULT 0,
  redis_mem_bytes     BIGINT NOT NULL DEFAULT 0,
  redis_keys          INTEGER NOT NULL DEFAULT 0,
  active_sessions_15m INTEGER NOT NULL DEFAULT 0,
  req_per_min         DOUBLE PRECISION NOT NULL DEFAULT 0,
  error_rate_pct      DOUBLE PRECISION NOT NULL DEFAULT 0,
  p95_latency_ms      DOUBLE PRECISION NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS system_metrics_snapshots_captured_ix
  ON system_metrics_snapshots(captured_at DESC);

-- 10. RSS publisher & feed health logs
CREATE TABLE IF NOT EXISTS feed_health_logs (
  id            TEXT PRIMARY KEY,
  checked_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  topic         TEXT NOT NULL,
  source        TEXT NOT NULL,
  url_host      TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('ok', 'error', 'cached')),
  duration_ms   DOUBLE PRECISION NOT NULL DEFAULT 0,
  entry_count   INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS feed_health_logs_checked_ix ON feed_health_logs(checked_at DESC);
CREATE INDEX IF NOT EXISTS feed_health_logs_source_ix ON feed_health_logs(source, checked_at DESC);

-- ============================================================================
-- Narrow SECURITY DEFINER Admin Helper Functions (pinned search_path)
-- ============================================================================

CREATE OR REPLACE FUNCTION admin_overview_counts()
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'totalAccounts', (SELECT COUNT(*)::int FROM accounts),
    'verifiedAccounts', (SELECT COUNT(*)::int FROM accounts WHERE email_verified_at IS NOT NULL),
    'suspendedAccounts', (SELECT COUNT(*)::int FROM accounts WHERE suspended_at IS NOT NULL),
    'pendingDeletionAccounts', (SELECT COUNT(*)::int FROM accounts WHERE deletion_scheduled_for IS NOT NULL),
    'newAccounts24h', (SELECT COUNT(*)::int FROM accounts WHERE created_at >= NOW() - INTERVAL '24 hours'),
    'newAccounts7d', (SELECT COUNT(*)::int FROM accounts WHERE created_at >= NOW() - INTERVAL '7 days'),
    'newAccounts30d', (SELECT COUNT(*)::int FROM accounts WHERE created_at >= NOW() - INTERVAL '30 days'),
    'activeAccounts24h', (
      SELECT COUNT(DISTINCT id)::int FROM accounts
      WHERE GREATEST(COALESCE(last_active_at, created_at), updated_at) >= NOW() - INTERVAL '24 hours'
    ),
    'activeAccounts7d', (
      SELECT COUNT(DISTINCT id)::int FROM accounts
      WHERE GREATEST(COALESCE(last_active_at, created_at), updated_at) >= NOW() - INTERVAL '7 days'
    ),
    'activeAccounts30d', (
      SELECT COUNT(DISTINCT id)::int FROM accounts
      WHERE GREATEST(COALESCE(last_active_at, created_at), updated_at) >= NOW() - INTERVAL '30 days'
    ),
    'approvedDevices', (SELECT COUNT(*)::int FROM devices WHERE approval_status = 'approved'),
    'pendingDevices', (SELECT COUNT(*)::int FROM devices WHERE approval_status = 'pending'),
    'revokedDevices', (SELECT COUNT(*)::int FROM devices WHERE approval_status = 'revoked'),
    'activeRefreshSessions', (
      SELECT COUNT(*)::int FROM refresh_sessions
      WHERE revoked_at IS NULL AND rotated_at IS NULL AND expires_at > NOW()
    ),
    'accountsWithPasskeys', (SELECT COUNT(DISTINCT account_id)::int FROM passkey_credentials),
    'accountsWithTotp', (SELECT COUNT(DISTINCT account_id)::int FROM totp_factors WHERE verified_at IS NOT NULL),
    'accountsOnboarded', (SELECT COUNT(*)::int FROM account_preferences WHERE onboarding_done_at IS NOT NULL),
    'oauthBreakdown', COALESCE((
      SELECT jsonb_object_agg(provider, cnt)
      FROM (SELECT provider, COUNT(*)::int AS cnt FROM auth_identities GROUP BY provider) sub
    ), '{}'::jsonb),
    'platformBreakdown', COALESCE((
      SELECT jsonb_object_agg(platform, cnt)
      FROM (
        SELECT platform, COUNT(*)::int AS cnt
        FROM devices
        WHERE approval_status != 'revoked'
        GROUP BY platform
      ) sub
    ), '{}'::jsonb),
    'uiModeBreakdown', COALESCE((
      SELECT jsonb_object_agg(ui_mode, cnt)
      FROM (SELECT ui_mode, COUNT(*)::int AS cnt FROM account_preferences GROUP BY ui_mode) sub
    ), '{}'::jsonb),
    'pgDbSizeBytes', pg_database_size(current_database()),
    'pgActiveConns', (
      SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()
    )
  );
$$;

CREATE OR REPLACE FUNCTION admin_list_accounts(
  p_search TEXT DEFAULT '',
  p_status TEXT DEFAULT 'all',
  p_limit  INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH filtered AS (
    SELECT
      a.id,
      a.email::text AS email,
      a.display_name,
      a.email_verified_at,
      a.e2ee_enabled,
      a.suspended_at,
      a.suspended_reason,
      a.deletion_requested_at,
      a.deletion_scheduled_for,
      a.last_active_at,
      a.created_at,
      a.updated_at,
      COALESCE(p.city, 'nyc') AS city,
      COALESCE(p.ui_mode, 'simple') AS ui_mode,
      p.onboarding_done_at,
      COALESCE(array_length(p.selected_interests, 1), 0) AS interest_count,
      (SELECT COUNT(*)::int FROM devices d WHERE d.account_id = a.id AND d.approval_status = 'approved') AS approved_devices,
      (SELECT COUNT(*)::int FROM devices d WHERE d.account_id = a.id AND d.approval_status = 'pending') AS pending_devices,
      (SELECT COUNT(*)::int FROM passkey_credentials pk WHERE pk.account_id = a.id) AS passkey_count,
      EXISTS(SELECT 1 FROM totp_factors t WHERE t.account_id = a.id AND t.verified_at IS NOT NULL) AS totp_enabled,
      COALESCE((SELECT array_agg(DISTINCT ai.provider ORDER BY ai.provider) FROM auth_identities ai WHERE ai.account_id = a.id), ARRAY[]::text[]) AS oauth_providers,
      (SELECT COUNT(*)::int FROM refresh_sessions rs WHERE rs.account_id = a.id AND rs.revoked_at IS NULL AND rs.rotated_at IS NULL AND rs.expires_at > NOW()) AS active_sessions,
      (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.account_id = a.id) AS last_device_seen_at,
      (SELECT COUNT(*)::int FROM http_request_logs h WHERE h.account_id = a.id AND h.created_at >= NOW() - INTERVAL '30 days') AS requests_30d,
      (SELECT COUNT(*)::int FROM usage_events u WHERE u.account_id = a.id AND u.created_at >= NOW() - INTERVAL '30 days') AS events_30d,
      (SELECT COUNT(*)::int FROM ai_usage_logs al WHERE al.account_id = a.id AND al.created_at >= NOW() - INTERVAL '30 days') AS ai_calls_30d,
      (SELECT COUNT(*)::int FROM http_request_logs h WHERE h.account_id = a.id AND h.status_code >= 400 AND h.created_at >= NOW() - INTERVAL '30 days') AS errors_30d
    FROM accounts a
    LEFT JOIN account_preferences p ON p.account_id = a.id
    WHERE (
      COALESCE(p_search, '') = ''
      OR a.email::text ILIKE '%' || p_search || '%'
      OR a.display_name ILIKE '%' || p_search || '%'
      OR a.id ILIKE '%' || p_search || '%'
    )
    AND (
      COALESCE(p_status, 'all') = 'all'
      OR (p_status = 'active' AND a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL)
      OR (p_status = 'suspended' AND a.suspended_at IS NOT NULL)
      OR (p_status = 'deleting' AND a.deletion_scheduled_for IS NOT NULL)
      OR (p_status = 'unverified' AND a.email_verified_at IS NULL)
    )
  )
  SELECT jsonb_build_object(
    'total', (SELECT COUNT(*)::int FROM filtered),
    'items', COALESCE((
      SELECT jsonb_agg(to_jsonb(row_data))
      FROM (
        SELECT
          id,
          email,
          display_name AS "displayName",
          email_verified_at AS "emailVerifiedAt",
          e2ee_enabled AS "e2eeEnabled",
          suspended_at AS "suspendedAt",
          suspended_reason AS "suspendedReason",
          deletion_requested_at AS "deletionRequestedAt",
          deletion_scheduled_for AS "deletionScheduledFor",
          GREATEST(last_active_at, last_device_seen_at, updated_at) AS "lastActiveAt",
          created_at AS "createdAt",
          city,
          ui_mode AS "uiMode",
          onboarding_done_at AS "onboardingDoneAt",
          interest_count AS "interestCount",
          approved_devices AS "approvedDevices",
          pending_devices AS "pendingDevices",
          passkey_count AS "passkeyCount",
          totp_enabled AS "totpEnabled",
          oauth_providers AS "oauthProviders",
          active_sessions AS "activeSessions",
          requests_30d AS "requests30d",
          events_30d AS "events30d",
          ai_calls_30d AS "aiCalls30d",
          errors_30d AS "errors30d"
        FROM filtered
        ORDER BY GREATEST(COALESCE(last_active_at, created_at), COALESCE(last_device_seen_at, created_at), updated_at) DESC
        LIMIT GREATEST(1, LEAST(p_limit, 200))
        OFFSET GREATEST(0, p_offset)
      ) row_data
    ), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION admin_get_account_detail(p_account_id TEXT)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_account_id) THEN NULL
    ELSE jsonb_build_object(
      'account', (
        SELECT jsonb_build_object(
          'id', a.id,
          'email', a.email::text,
          'displayName', a.display_name,
          'emailVerifiedAt', a.email_verified_at,
          'e2eeEnabled', a.e2ee_enabled,
          'dekKeyVersion', a.dek_key_version,
          'suspendedAt', a.suspended_at,
          'suspendedReason', a.suspended_reason,
          'deletionRequestedAt', a.deletion_requested_at,
          'deletionScheduledFor', a.deletion_scheduled_for,
          'lastActiveAt', a.last_active_at,
          'createdAt', a.created_at,
          'updatedAt', a.updated_at
        )
        FROM accounts a WHERE a.id = p_account_id
      ),
      'preferences', (
        SELECT jsonb_build_object(
          'uiMode', p.ui_mode,
          'tuningCode', p.tuning_code,
          'alertPreset', p.alert_preset,
          'alertLimit', p.alert_limit,
          'quietEnabled', p.quiet_enabled,
          'quietStart', p.quiet_start,
          'quietEnd', p.quiet_end,
          'city', p.city,
          'selectedInterests', p.selected_interests,
          'onboardingDoneAt', p.onboarding_done_at,
          'updatedAt', p.updated_at
        )
        FROM account_preferences p WHERE p.account_id = p_account_id
      ),
      'devices', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', d.id,
          'label', d.label,
          'platform', d.platform,
          'approvalStatus', d.approval_status,
          'approvedByDeviceId', d.approved_by_device_id,
          'approvedAt', d.approved_at,
          'revokedAt', d.revoked_at,
          'lastSeenAt', d.last_seen_at,
          'createdAt', d.created_at
        ) ORDER BY d.created_at DESC)
        FROM devices d WHERE d.account_id = p_account_id
      ), '[]'::jsonb),
      'passkeys', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', pk.id,
          'label', pk.label,
          'deviceType', pk.device_type,
          'backedUp', pk.backed_up,
          'counter', pk.counter,
          'lastUsedAt', pk.last_used_at,
          'createdAt', pk.created_at
        ) ORDER BY pk.created_at ASC)
        FROM passkey_credentials pk WHERE pk.account_id = p_account_id
      ), '[]'::jsonb),
      'identities', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', ai.id,
          'provider', ai.provider,
          'providerEmail', ai.provider_email::text,
          'emailVerified', ai.email_verified,
          'createdAt', ai.created_at
        ) ORDER BY ai.created_at ASC)
        FROM auth_identities ai WHERE ai.account_id = p_account_id
      ), '[]'::jsonb),
      'totp', (
        SELECT jsonb_build_object(
          'enabled', (t.verified_at IS NOT NULL),
          'verifiedAt', t.verified_at,
          'recoveryCodesRemaining', COALESCE(array_length(t.recovery_hashes, 1), 0),
          'createdAt', t.created_at
        )
        FROM totp_factors t WHERE t.account_id = p_account_id
      ),
      'activeSessionCount', (
        SELECT COUNT(*)::int FROM refresh_sessions rs
        WHERE rs.account_id = p_account_id AND rs.revoked_at IS NULL AND rs.rotated_at IS NULL AND rs.expires_at > NOW()
      ),
      'assistantMemoryBytes', COALESCE((
        SELECT octet_length(am.ciphertext)::int FROM account_assistant_memory am WHERE am.account_id = p_account_id
      ), 0),
      'auditEvents', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', ev.id,
          'deviceId', ev.device_id,
          'eventType', ev.event_type,
          'ipHash', ev.ip_hash,
          'metadata', ev.metadata,
          'createdAt', ev.created_at
        ) ORDER BY ev.created_at DESC)
        FROM (
          SELECT * FROM audit_events WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 100
        ) ev
      ), '[]'::jsonb)
    )
  END;
$$;

CREATE OR REPLACE FUNCTION admin_list_audit_events(
  p_account_id TEXT DEFAULT NULL,
  p_event_type TEXT DEFAULT NULL,
  p_limit      INTEGER DEFAULT 100,
  p_offset     INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH filtered AS (
    SELECT
      e.id,
      e.account_id,
      a.email::text AS account_email,
      a.display_name AS account_name,
      e.device_id,
      e.event_type,
      e.ip_hash,
      e.metadata,
      e.created_at
    FROM audit_events e
    LEFT JOIN accounts a ON a.id = e.account_id
    WHERE (p_account_id IS NULL OR p_account_id = '' OR e.account_id = p_account_id)
      AND (p_event_type IS NULL OR p_event_type = '' OR e.event_type ILIKE '%' || p_event_type || '%')
  )
  SELECT jsonb_build_object(
    'total', (SELECT COUNT(*)::int FROM filtered),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'accountId', r.account_id,
        'accountEmail', r.account_email,
        'accountName', r.account_name,
        'deviceId', r.device_id,
        'eventType', r.event_type,
        'ipHash', r.ip_hash,
        'metadata', r.metadata,
        'createdAt', r.created_at
      ))
      FROM (
        SELECT * FROM filtered
        ORDER BY created_at DESC
        LIMIT GREATEST(1, LEAST(p_limit, 500))
        OFFSET GREATEST(0, p_offset)
      ) r
    ), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION admin_user_growth_series(p_days INTEGER DEFAULT 30)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH days AS (
    SELECT generate_series(
      date_trunc('day', NOW() - (GREATEST(1, LEAST(p_days, 90)) - 1) * INTERVAL '1 day'),
      date_trunc('day', NOW()),
      INTERVAL '1 day'
    ) AS day_bucket
  ),
  signups AS (
    SELECT date_trunc('day', created_at) AS day_bucket, COUNT(*)::int AS cnt
    FROM accounts
    WHERE created_at >= date_trunc('day', NOW() - (GREATEST(1, LEAST(p_days, 90)) - 1) * INTERVAL '1 day')
    GROUP BY 1
  ),
  active_http AS (
    SELECT date_trunc('day', created_at) AS day_bucket, account_id
    FROM http_request_logs
    WHERE account_id IS NOT NULL
      AND created_at >= date_trunc('day', NOW() - (GREATEST(1, LEAST(p_days, 90)) - 1) * INTERVAL '1 day')
    UNION
    SELECT date_trunc('day', created_at) AS day_bucket, account_id
    FROM usage_events
    WHERE account_id IS NOT NULL
      AND created_at >= date_trunc('day', NOW() - (GREATEST(1, LEAST(p_days, 90)) - 1) * INTERVAL '1 day')
    UNION
    SELECT date_trunc('day', created_at) AS day_bucket, account_id
    FROM audit_events
    WHERE created_at >= date_trunc('day', NOW() - (GREATEST(1, LEAST(p_days, 90)) - 1) * INTERVAL '1 day')
  ),
  dau AS (
    SELECT day_bucket, COUNT(DISTINCT account_id)::int AS cnt
    FROM active_http
    GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'bucket', to_char(d.day_bucket AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'newAccounts', COALESCE(s.cnt, 0),
    'activeAccounts', COALESCE(u.cnt, 0)
  ) ORDER BY d.day_bucket ASC), '[]'::jsonb)
  FROM days d
  LEFT JOIN signups s ON s.day_bucket = d.day_bucket
  LEFT JOIN dau u ON u.day_bucket = d.day_bucket;
$$;

CREATE OR REPLACE FUNCTION admin_update_account(
  p_account_id    TEXT,
  p_display_name  TEXT DEFAULT NULL,
  p_force_verify  BOOLEAN DEFAULT NULL,
  p_suspend       BOOLEAN DEFAULT NULL,
  p_suspend_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row accounts%ROWTYPE;
BEGIN
  UPDATE accounts
  SET
    display_name = COALESCE(NULLIF(p_display_name, ''), display_name),
    email_verified_at = CASE
      WHEN p_force_verify IS TRUE THEN COALESCE(email_verified_at, NOW())
      ELSE email_verified_at
    END,
    suspended_at = CASE
      WHEN p_suspend IS TRUE THEN COALESCE(suspended_at, NOW())
      WHEN p_suspend IS FALSE THEN NULL
      ELSE suspended_at
    END,
    suspended_reason = CASE
      WHEN p_suspend IS TRUE THEN COALESCE(p_suspend_reason, suspended_reason, 'Suspended by administrator')
      WHEN p_suspend IS FALSE THEN NULL
      ELSE suspended_reason
    END,
    updated_at = NOW()
  WHERE id = p_account_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF p_suspend IS TRUE THEN
    UPDATE refresh_sessions
    SET revoked_at = COALESCE(revoked_at, NOW())
    WHERE account_id = p_account_id AND revoked_at IS NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'email', v_row.email::text,
    'displayName', v_row.display_name,
    'emailVerifiedAt', v_row.email_verified_at,
    'suspendedAt', v_row.suspended_at,
    'suspendedReason', v_row.suspended_reason,
    'deletionScheduledFor', v_row.deletion_scheduled_for,
    'updatedAt', v_row.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION admin_manage_deletion(
  p_account_id    TEXT,
  p_action        TEXT,
  p_scheduled_for TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  IF p_action = 'schedule' THEN
    UPDATE accounts
    SET deletion_requested_at = NOW(),
        deletion_scheduled_for = COALESCE(p_scheduled_for, NOW() + INTERVAL '30 days'),
        updated_at = NOW()
    WHERE id = p_account_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN jsonb_build_object('ok', v_deleted > 0, 'action', 'schedule');
  ELSIF p_action = 'cancel' THEN
    UPDATE accounts
    SET deletion_requested_at = NULL,
        deletion_scheduled_for = NULL,
        updated_at = NOW()
    WHERE id = p_account_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN jsonb_build_object('ok', v_deleted > 0, 'action', 'cancel');
  ELSIF p_action = 'purge' THEN
    DELETE FROM accounts WHERE id = p_account_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN jsonb_build_object('ok', v_deleted > 0, 'action', 'purge');
  END IF;
  RETURN jsonb_build_object('ok', false, 'action', p_action);
END;
$$;

CREATE OR REPLACE FUNCTION admin_manage_device(
  p_account_id TEXT,
  p_device_id  TEXT,
  p_action     TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_action = 'approve' THEN
    UPDATE devices
    SET approval_status = 'approved',
        approved_at = NOW(),
        last_seen_at = NOW()
    WHERE account_id = p_account_id AND id = p_device_id AND approval_status = 'pending';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
  ELSIF p_action = 'revoke' THEN
    UPDATE devices
    SET approval_status = 'revoked',
        revoked_at = NOW()
    WHERE account_id = p_account_id AND id = p_device_id AND approval_status != 'revoked';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count > 0 THEN
      UPDATE refresh_sessions
      SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE account_id = p_account_id AND device_id = p_device_id AND revoked_at IS NULL;
    END IF;
    RETURN v_count > 0;
  END IF;
  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION admin_revoke_all_sessions(p_account_id TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE refresh_sessions
  SET revoked_at = COALESCE(revoked_at, NOW())
  WHERE account_id = p_account_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION admin_reset_security_factor(
  p_account_id TEXT,
  p_kind       TEXT,
  p_factor_id  TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_kind = 'totp' THEN
    DELETE FROM totp_factors WHERE account_id = p_account_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
  ELSIF p_kind = 'passkey' AND p_factor_id IS NOT NULL THEN
    DELETE FROM passkey_credentials WHERE account_id = p_account_id AND id = p_factor_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
  END IF;
  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION admin_touch_account_active(p_account_id TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE accounts SET last_active_at = NOW() WHERE id = p_account_id;
$$;

CREATE OR REPLACE FUNCTION admin_table_stats()
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'tableName', c.relname,
    'approxRows', GREATEST(0, COALESCE(s.n_live_tup, 0))::bigint,
    'totalBytes', pg_total_relation_size(c.oid)::bigint
  ) ORDER BY pg_total_relation_size(c.oid) DESC), '[]'::jsonb)
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
  WHERE n.nspname = 'public' AND c.relkind = 'r';
$$;

REVOKE ALL ON FUNCTION admin_overview_counts() FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_list_accounts(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_get_account_detail(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_list_audit_events(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_user_growth_series(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_update_account(TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_manage_deletion(TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_manage_device(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_revoke_all_sessions(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_reset_security_factor(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_touch_account_active(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_table_stats() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      admin_credentials,
      admin_sessions,
      admin_audit_log,
      system_settings,
      http_request_logs,
      ai_usage_logs,
      usage_events,
      system_metrics_snapshots,
      feed_health_logs
    TO dayflow_app;

    GRANT EXECUTE ON FUNCTION admin_overview_counts() TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_list_accounts(TEXT, TEXT, INTEGER, INTEGER) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_get_account_detail(TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_list_audit_events(TEXT, TEXT, INTEGER, INTEGER) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_user_growth_series(INTEGER) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_update_account(TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_manage_deletion(TEXT, TEXT, TIMESTAMPTZ) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_manage_device(TEXT, TEXT, TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_revoke_all_sessions(TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_reset_security_factor(TEXT, TEXT, TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_touch_account_active(TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION admin_table_stats() TO dayflow_app;
  END IF;
END $$;
