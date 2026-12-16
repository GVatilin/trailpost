import os
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen

import psycopg2
from airflow.decorators import dag, task


@dag(
    schedule="*/5 * * * *",
    start_date=datetime(2024, 1, 1, tzinfo=timezone.utc),
    catchup=False,
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(seconds=20)},
)
def foresthill_pipeline():
    @task
    def load_archive():
        with urlopen(
            Request("http://inference:8000/archive/refresh", method="POST"), timeout=90
        ) as response:
            print(response.read().decode())

    @task
    def refresh_metrics():
        with (
            psycopg2.connect(os.environ["DATABASE_URL"]) as connection,
            connection.cursor() as cursor,
        ):
            cursor.execute("""
                INSERT INTO hourly_metrics(run_id,race_hour,forecasts,warnings,mae)
                SELECT run_id,minute/60,count(*),count(*) FILTER(WHERE estimate > capacity),
                       avg(abs(estimate-actual))
                FROM forecasts GROUP BY run_id,minute/60
                ON CONFLICT(run_id,race_hour) DO UPDATE SET forecasts=excluded.forecasts,
                    warnings=excluded.warnings,mae=excluded.mae,refreshed_at=now()
            """)

    @task
    def update_model():
        with urlopen(
            Request("http://inference:8000/models/train?scheduled=true", method="POST"),
            timeout=90,
        ) as response:
            print(response.read().decode())

    load_archive() >> refresh_metrics() >> update_model()


foresthill_pipeline()
