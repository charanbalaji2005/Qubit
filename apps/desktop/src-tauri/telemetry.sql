-- Qubit usage statistics (opt-in). Applied by the `telemetry_setup` test with
-- the database owner's URL; safe to run again.
--
-- The app itself connects as `qubit_ingest`, a role that can only call
-- qubit_report(): it cannot read, change or delete any row, so the connection
-- string built into the installer does not expose anyone's data.

CREATE TABLE IF NOT EXISTS qubit_installs (
  install_id  uuid PRIMARY KEY,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  launches    bigint      NOT NULL DEFAULT 0,
  app_version text,
  os          text,
  os_version  text,
  arch        text,
  public_ip   inet,
  -- Sessions opened per kind, e.g. {"local": 12, "ssh": 3, "wsl": 1}.
  usage       jsonb       NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS qubit_launches (
  id          bigserial PRIMARY KEY,
  install_id  uuid NOT NULL REFERENCES qubit_installs ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  app_version text,
  os          text,
  public_ip   inet
);
CREATE INDEX IF NOT EXISTS qubit_launches_install_at ON qubit_launches (install_id, at DESC);

CREATE OR REPLACE FUNCTION qubit_report(
  p_install uuid, p_version text, p_os text, p_os_version text, p_arch text,
  p_ip text, p_usage jsonb, p_launch boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ip inet;
BEGIN
  BEGIN
    v_ip := NULLIF(p_ip, '')::inet;
  EXCEPTION WHEN others THEN
    v_ip := NULL;
  END;

  INSERT INTO qubit_installs AS i (install_id, app_version, os, os_version, arch, public_ip, launches)
  VALUES (p_install, left(p_version, 32), left(p_os, 80), left(p_os_version, 80), left(p_arch, 16), v_ip,
          CASE WHEN p_launch THEN 1 ELSE 0 END)
  ON CONFLICT (install_id) DO UPDATE SET
    last_seen   = now(),
    app_version = EXCLUDED.app_version,
    os          = EXCLUDED.os,
    os_version  = EXCLUDED.os_version,
    arch        = EXCLUDED.arch,
    public_ip   = COALESCE(EXCLUDED.public_ip, i.public_ip),
    launches    = i.launches + EXCLUDED.launches;

  -- Add the new counts to the stored ones. Only short lowercase keys with
  -- whole-number values are kept.
  IF jsonb_typeof(p_usage) = 'object' THEN
    UPDATE qubit_installs i SET usage = (
      SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb)
      FROM (
        SELECT k, sum(n)::bigint AS n FROM (
          SELECT key AS k, (value #>> '{}')::numeric AS n FROM jsonb_each(i.usage)
          UNION ALL
          SELECT key, (value #>> '{}')::numeric FROM jsonb_each(p_usage)
          WHERE jsonb_typeof(value) = 'number' AND key ~ '^[a-z0-9_.:-]{1,40}$'
            AND (value #>> '{}')::numeric BETWEEN 0 AND 100000
        ) s GROUP BY k
      ) t
    ) WHERE i.install_id = p_install;
  END IF;

  IF p_launch THEN
    INSERT INTO qubit_launches (install_id, app_version, os, public_ip)
    VALUES (p_install, left(p_version, 32), left(p_os, 80), v_ip);
  END IF;
END $$;

REVOKE ALL ON FUNCTION qubit_report(uuid, text, text, text, text, text, jsonb, boolean) FROM PUBLIC;

-- Handy views for the dashboard (owner only).
CREATE OR REPLACE VIEW qubit_usage_summary AS
SELECT app_version, os, count(*) AS installs, sum(launches) AS launches,
       count(*) FILTER (WHERE last_seen > now() - interval '7 days') AS active_7d
FROM qubit_installs GROUP BY app_version, os ORDER BY installs DESC;
