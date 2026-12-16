import json
import time

from confluent_kafka import Producer

from .common import BROKER, FINISH, FIRST, TOPIC, database, logger
from .simulation import WINDOW, batch


log = logger("replay")


def dispatch(producer):
    with database() as db:
        db.execute("""
            SELECT * FROM runs WHERE course_wide AND (sent<target OR (playing AND next_tick<=now()))
            ORDER BY id DESC LIMIT 1 FOR UPDATE
        """)
        run = db.fetchone()
        if not run:
            return False
        minute = run["sent"] + 5
        finish = FINISH + (5 if run["delayed"] else 0)
        if minute > finish:
            db.execute("UPDATE runs SET playing=false WHERE id=%s", (run["id"],))
            return False
        lower = 0 if minute == FIRST else (minute - 5) * 60
        message = {
            "run": run["id"],
            "minute": minute,
            "marks": batch(db, run, lower, minute * 60),
        }
        start = run["scenario_start"]
        if run["scenario"] == "pause" and minute == start + 5:
            message["resume_at"] = time.time() + 15
            db.execute(
                "UPDATE runs SET blocked_until=to_timestamp(%s) WHERE id=%s",
                (message["resume_at"], run["id"]),
            )
        repeat = run["scenario"] == "duplicates" and start < minute <= start + WINDOW
        errors = []

        def delivered(error, record):
            if error:
                errors.append(str(error))

        for _ in range(2 if repeat else 1):
            producer.produce(
                TOPIC,
                key=str(run["id"]),
                value=json.dumps(message),
                on_delivery=delivered,
            )
        if producer.flush(6) or errors:
            raise RuntimeError(f"Tick delivery failed: {errors}")
        db.execute(
            """
            UPDATE runs SET sent=%s,target=greatest(target,%s),playing=playing AND %s < %s,
                next_tick=now()+ interval '1 second' * 300.0/speed WHERE id=%s
        """,
            (minute, minute, minute, finish, run["id"]),
        )
        return True


def publish(stop):
    producer = Producer(
        {
            "bootstrap.servers": BROKER,
            "linger.ms": 0,
            "enable.idempotence": True,
            "message.timeout.ms": 5000,
        }
    )
    while not stop.is_set():
        try:
            if not dispatch(producer):
                stop.wait(0.25)
        except Exception:
            log.exception("Race tick delivery will retry")
            stop.wait(1)
