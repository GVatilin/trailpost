import logging
import os
from contextlib import contextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor


FIRST = 0
LAST = 1785
FINISH = LAST + 15
TOPIC = "western-states.checkpoints"
BROKER = os.getenv("KAFKA_BROKER", "kafka:9092")


@contextmanager
def database():
    connection = psycopg2.connect(
        os.environ["DATABASE_URL"], cursor_factory=RealDictCursor
    )
    try:
        with connection, connection.cursor() as cursor:
            yield cursor
    finally:
        connection.close()


def logger(name):
    log = logging.getLogger(name)
    if not log.handlers:
        directory = Path(os.getenv("LOG_DIR", "/tmp/foresthill"))
        directory.mkdir(parents=True, exist_ok=True)
        output = RotatingFileHandler(
            directory / f"{name}.log", maxBytes=2_000_000, backupCount=2
        )
        for handler in (logging.StreamHandler(), output):
            handler.setFormatter(
                logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
            )
            log.addHandler(handler)
        log.setLevel(logging.INFO)
    return log
