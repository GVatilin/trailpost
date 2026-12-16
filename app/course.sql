SELECT pg_advisory_xact_lock(900);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='runs' AND column_name='course_wide') THEN
        ALTER TABLE runs ADD COLUMN course_wide boolean NOT NULL DEFAULT false;
        ALTER TABLE runs ALTER COLUMN course_wide SET DEFAULT true,
            ALTER COLUMN minute SET DEFAULT -5, ALTER COLUMN sent SET DEFAULT -5,
            ALTER COLUMN capacity SET DEFAULT 12;
        UPDATE runs SET playing=false;
        ALTER TABLE forecasts ADD COLUMN station text NOT NULL DEFAULT 'foresthill';
        ALTER TABLE forecasts DROP CONSTRAINT forecasts_pkey,
            ADD PRIMARY KEY(run_id,minute,station);
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS station_limits (
    run_id integer REFERENCES runs, station text NOT NULL,
    capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 500),
    PRIMARY KEY(run_id,station)
);
CREATE INDEX IF NOT EXISTS forecast_history ON forecasts(run_id,station,minute);
GRANT SELECT ON station_limits TO dashboard;
CREATE TABLE IF NOT EXISTS course_points (
    station text PRIMARY KEY, name text NOT NULL, kind text NOT NULL, distance_km numeric NOT NULL
);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
               AND table_name='course_points' AND column_name='mile') THEN
        ALTER TABLE course_points RENAME COLUMN mile TO distance_km;
        UPDATE course_points SET distance_km=round(distance_km * 1.609344, 1);
    END IF;
END $$;
GRANT SELECT ON course_points TO dashboard;

ALTER TABLE runs
    ADD COLUMN IF NOT EXISTS scenario text NOT NULL DEFAULT 'normal',
    ADD COLUMN IF NOT EXISTS scenario_station text,
    ADD COLUMN IF NOT EXISTS scenario_start integer,
    ADD COLUMN IF NOT EXISTS blocked_until timestamptz,
    ADD COLUMN IF NOT EXISTS duplicates integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rollback_at integer;
ALTER TABLE forecasts ADD COLUMN IF NOT EXISTS baseline integer;
ALTER TABLE station_limits ADD COLUMN IF NOT EXISTS resources jsonb;

CREATE TABLE IF NOT EXISTS incidents (
    id bigserial PRIMARY KEY, run_id integer NOT NULL REFERENCES runs,
    station text NOT NULL REFERENCES course_points, opened integer NOT NULL,
    last_seen integer NOT NULL, peak integer NOT NULL, capacity integer NOT NULL,
    status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','acknowledged','closed')),
    owner text, closed integer, ended integer, actions jsonb NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS incident_streak ON incidents(run_id,station) WHERE ended IS NULL;
CREATE INDEX IF NOT EXISTS incident_list ON incidents(run_id,opened DESC);

CREATE TABLE IF NOT EXISTS experiments (
    id bigserial PRIMARY KEY, version text NOT NULL REFERENCES models,
    fingerprint text NOT NULL, duration_ms integer NOT NULL, source text NOT NULL,
    metrics jsonb NOT NULL, decision text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    tracking_id text, experiment_id text, model_number integer
);
CREATE TABLE IF NOT EXISTS model_changes (
    id bigserial PRIMARY KEY, version text NOT NULL REFERENCES models,
    reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON incidents,experiments,model_changes TO dashboard;
