CREATE TABLE IF NOT EXISTS archive (
    year integer NOT NULL, bib text NOT NULL, station text NOT NULL,
    elapsed integer NOT NULL CHECK (elapsed >= 0), PRIMARY KEY (year,bib,station)
);
CREATE INDEX IF NOT EXISTS archive_clock ON archive(year,elapsed);
CREATE TABLE IF NOT EXISTS seasons (
    year integer PRIMARY KEY, runners integer NOT NULL,
    counts integer[] NOT NULL, usable boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS models (
    version text PRIMARY KEY, weights double precision[] NOT NULL,
    years integer[] NOT NULL, samples integer NOT NULL, validation_mae double precision NOT NULL,
    trained_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS registry (
    id integer PRIMARY KEY CHECK(id=1), version text NOT NULL REFERENCES models
);
CREATE TABLE IF NOT EXISTS runs (
    id serial PRIMARY KEY, year integer NOT NULL REFERENCES seasons,
    minute integer NOT NULL DEFAULT 475, sent integer NOT NULL DEFAULT 475,
    target integer NOT NULL, delayed boolean NOT NULL DEFAULT false, playing boolean NOT NULL DEFAULT false,
    speed integer NOT NULL DEFAULT 300, capacity integer NOT NULL DEFAULT 15,
    next_tick timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS observations (
    run_id integer REFERENCES runs, station text NOT NULL, bib text NOT NULL, elapsed integer NOT NULL,
    PRIMARY KEY (run_id,station,bib)
);
CREATE INDEX IF NOT EXISTS observation_clock ON observations(run_id,station,elapsed);
CREATE TABLE IF NOT EXISTS forecasts (
    run_id integer REFERENCES runs, minute integer NOT NULL, version text REFERENCES models,
    estimate double precision NOT NULL, actual integer, capacity integer NOT NULL,
    latency_ms double precision NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id,minute)
);
CREATE TABLE IF NOT EXISTS hourly_metrics (
    run_id integer REFERENCES runs, race_hour integer NOT NULL, forecasts integer NOT NULL,
    warnings integer NOT NULL, mae double precision, refreshed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(run_id,race_hour)
);
CREATE ROLE dashboard LOGIN PASSWORD 'dashboard';
GRANT USAGE ON SCHEMA public TO dashboard;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO dashboard;
