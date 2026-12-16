import json
import threading
import time
from pathlib import Path
from contextlib import asynccontextmanager

from confluent_kafka import Consumer, KafkaError, KafkaException
from confluent_kafka.admin import AdminClient, NewTopic
from fastapi import FastAPI, HTTPException
from prometheus_client import Counter, Histogram
from psycopg2.extras import execute_values
from pydantic import BaseModel

from . import model, operations, simulation, tracking
from .course import COURSE, STATIONS, DEFAULT_CAPACITY
from .common import BROKER, FIRST, LAST, TOPIC, database, logger
from .metrics import expose_metrics


log = logger("inference")
forecasts_written = Counter(
    "trailpost_forecasts_written", "Station forecasts committed to PostgreSQL"
)
tick_duration = Histogram(
    "trailpost_tick_duration_seconds",
    "Time to process and commit a new Kafka race tick",
)
duplicates = Counter("trailpost_duplicate_ticks", "Previously processed Kafka ticks")
rollbacks = Counter(
    "trailpost_demo_rollbacks", "Automatic weak model rollbacks in simulations"
)


def predict_at(db, run_id, minute):
    db.execute(
        "SELECT version,weights FROM models JOIN registry USING(version) WHERE id=1"
    )
    active = db.fetchone()
    db.execute(
        """
        SELECT station,elapsed FROM observations
        WHERE run_id=%s AND elapsed >= %s AND elapsed < %s
    """,
        (run_id, (minute - 180) * 60, minute * 60),
    )
    times = model.station_times(db.fetchall())
    return active["version"], {
        station: model.estimate(
            active["weights"], model.features(times, station, minute)
        )
        for station in STATIONS
    }


def process(message):
    started = time.monotonic()
    run_id, minute = message["run"], message["minute"]
    forecast_count = 0
    with database() as db:
        db.execute("SELECT * FROM runs WHERE id=%s FOR UPDATE", (run_id,))
        run = db.fetchone()
        if minute <= run["minute"]:
            db.execute("UPDATE runs SET duplicates=duplicates+1 WHERE id=%s", (run_id,))
            duplicates.inc()
            return
        if minute != run["minute"] + 5:
            raise ValueError(f"Unexpected race tick {minute} after {run['minute']}")
        marks = [
            (run_id, item["station"], item["bib"], item["elapsed"])
            for item in message["marks"]
        ]
        if marks:
            execute_values(
                db, "INSERT INTO observations VALUES %s ON CONFLICT DO NOTHING", marks
            )
        simulation.close_windows(db, run, minute)
        weak = (
            run["scenario"] == "weak"
            and minute >= run["scenario_start"]
            and run["rollback_at"] is None
        )
        if weak:
            comparison = simulation.compare_models(db, run_id)
            if (
                comparison["windows"] >= 3
                and comparison["weak_mae"] > comparison["baseline_mae"]
            ):
                db.execute(
                    "UPDATE runs SET rollback_at=%s WHERE id=%s", (minute, run_id)
                )
                weak = False
                rollbacks.inc()
                log.info("Test model rolled back run=%s minute=%s", run_id, minute)
        if FIRST <= minute <= LAST:
            version, expected = predict_at(db, run_id, minute)
            db.execute(
                "SELECT station,capacity FROM station_limits WHERE run_id=%s", (run_id,)
            )
            limits = {r["station"]: r["capacity"] for r in db.fetchall()}
            latency = (time.monotonic() - started) * 1000
            execute_values(
                db,
                """
                INSERT INTO forecasts(run_id,station,minute,version,estimate,capacity,latency_ms,baseline)
                VALUES %s
            """,
                [
                    (
                        run_id,
                        station,
                        minute,
                        "demo-30" if weak else version,
                        30 if weak else count,
                        limits.get(station, DEFAULT_CAPACITY),
                        latency,
                        count if weak else None,
                    )
                    for station, count in expected.items()
                ],
            )
            forecast_count = len(expected)
        operations.refresh_incidents(db, run_id, minute)
        db.execute("UPDATE runs SET minute=%s WHERE id=%s", (minute, run_id))
    forecasts_written.inc(forecast_count)
    tick_duration.observe(time.monotonic() - started)
    log.info("tick run=%s minute=%s marks=%s", run_id, minute, len(marks))


def consume(stop):
    while not stop.is_set():
        consumer = Consumer(
            {
                "bootstrap.servers": BROKER,
                "group.id": "western-states-inference",
                "auto.offset.reset": "earliest",
                "enable.auto.commit": False,
            }
        )
        try:
            consumer.subscribe([TOPIC])
            while not stop.is_set():
                event = consumer.poll(0.5)
                if event is None:
                    continue
                if event.error():
                    raise KafkaException(event.error())
                message = json.loads(event.value())
                if "resume_at" in message and stop.wait(
                    max(0, message["resume_at"] - time.time())
                ):
                    return
                process(message)
                consumer.commit(message=event, asynchronous=False)
        except Exception:
            log.exception("Consumer will resume from its committed offset")
            stop.wait(1)
        finally:
            consumer.close()


@asynccontextmanager
async def lifespan(app):
    with database() as db:
        db.execute(Path(__file__).with_name("course.sql").read_text())
        execute_values(
            db,
            """
            INSERT INTO course_points(station,name,kind,distance_km) VALUES %s ON CONFLICT(station)
            DO UPDATE SET name=excluded.name,kind=excluded.kind,distance_km=excluded.distance_km
        """,
            [(p["station"], p["name"], p["kind"], p["distance_km"]) for p in COURSE],
        )
        operations.backfill_incidents(db)
    model.refresh_archive()
    model.train("route-v1", "startup")
    model.train("route-v2", "startup")
    admin = AdminClient({"bootstrap.servers": BROKER})
    future = admin.create_topics([NewTopic(TOPIC, 1, 1)])[TOPIC]
    try:
        future.result()
    except KafkaException as error:
        if error.args[0].code() != KafkaError.TOPIC_ALREADY_EXISTS:
            raise
    stop = threading.Event()
    worker = threading.Thread(target=consume, args=(stop,), daemon=True)
    worker.start()
    tracker = threading.Thread(target=tracking.sync, args=(stop,), daemon=True)
    tracker.start()
    yield
    stop.set()
    worker.join(timeout=8)
    tracker.join(timeout=5)


app = FastAPI(title="Trailpost · Сервис прогнозов", version="1.0", lifespan=lifespan)
expose_metrics(app)


@app.get("/health")
def health():
    return {"status": "ok"}


class PredictionRequest(BaseModel):
    run_id: int
    station: str = "foresthill"


@app.post("/predict")
def predict(request: PredictionRequest):
    with database() as db:
        db.execute("SELECT * FROM runs WHERE id=%s", (request.run_id,))
        run = db.fetchone()
        if not run:
            raise HTTPException(404, "Сеанс не найден")
        if not run["course_wide"]:
            raise HTTPException(409, "Исторический сеанс доступен для просмотра")
        if request.station not in STATIONS:
            raise HTTPException(422, "Выберите пункт питания")
        if not FIRST <= run["minute"] <= LAST:
            raise HTTPException(409, "Сейчас нет открытого прогнозного интервала")
        if (
            run["scenario"] == "weak"
            and run["minute"] >= run["scenario_start"]
            and run["rollback_at"] is None
        ):
            return {
                "minute": run["minute"],
                "version": "demo-30",
                "station": request.station,
                "expected": 30,
            }
        version, count = predict_at(db, request.run_id, run["minute"])
        return {
            "minute": run["minute"],
            "version": version,
            "station": request.station,
            "expected": count[request.station],
        }


@app.post("/archive/refresh")
def refresh():
    result = model.refresh_archive()
    log.info("Archive refreshed %s", result)
    return result


@app.post("/models/train")
def train(scheduled: bool = False):
    result = model.train("route-v2", "airflow" if scheduled else "manual")
    log.info("Model evaluated %s", result)
    return result


@app.post("/models/{version}/activate")
def activate(version: str):
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(902)")
        db.execute(
            "SELECT version FROM models WHERE version=%s AND version LIKE 'route-%%'",
            (version,),
        )
        if not db.fetchone():
            raise HTTPException(404, "Версия не найдена")
        model.activate(db, version, "Ручное переключение")
    log.info("Activated model %s", version)
    return {"active": version}
