import hashlib
import json
import time
from bisect import bisect_left
from collections import Counter, defaultdict

import numpy as np
from psycopg2.extras import Json, execute_values

from .archive import source_rows
from .common import FIRST, LAST, database
from .course import DEFAULT_CAPACITY, FEEDS, SPLITS, STATIONS


INTERVALS = ((0, 15), (15, 30), (30, 60), (60, 90), (90, 150))
PENALTY = 20


def refresh_archive():
    marks = []
    runners = Counter()
    counts = defaultdict(Counter)
    for year, bib, times in source_rows():
        runners[year] += 1
        for station, elapsed in zip(SPLITS, times):
            if elapsed is not None:
                marks.append((year, bib, station, elapsed))
                counts[year][station] += 1
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(901)")
        db.execute(
            "CREATE TEMP TABLE incoming (LIKE archive INCLUDING INDEXES) ON COMMIT DROP"
        )
        execute_values(db, "INSERT INTO incoming VALUES %s", marks, page_size=2000)
        db.execute("""
            INSERT INTO archive SELECT * FROM incoming ON CONFLICT(year,bib,station) DO UPDATE
            SET elapsed=excluded.elapsed WHERE archive.elapsed <> excluded.elapsed
        """)
        db.execute("""
            DELETE FROM archive a WHERE NOT EXISTS (SELECT 1 FROM incoming i
            WHERE (i.year,i.bib,i.station) = (a.year,a.bib,a.station))
        """)
        seasons = []
        for year, total in runners.items():
            covered = [counts[year][s] for s in STATIONS]
            seasons.append((year, total, covered, any(n >= total / 2 for n in covered)))
        execute_values(
            db,
            """
            INSERT INTO seasons VALUES %s ON CONFLICT(year) DO UPDATE SET
            runners=excluded.runners,counts=excluded.counts,usable=excluded.usable
        """,
            seasons,
        )
    return {
        "years": len(runners),
        "marks": len(marks),
        "excluded": [y for y, _, _, ok in seasons if not ok],
    }


def station_times(rows):
    times = {s: [] for s in SPLITS}
    for row in rows:
        times[row["station"]].append(row["elapsed"])
    for values in times.values():
        values.sort()
    return times


def features(times, station, minute):
    end = minute * 60
    values = [1.0]
    feeds = FEEDS[station]
    for key in (None,) * (3 - len(feeds)) + feeds:
        stamps = times.get(key, [])
        for lo, hi in INTERVALS:
            count = bisect_left(stamps, end - lo * 60) - bisect_left(
                stamps, end - hi * 60
            )
            values.append(count * 15 / (hi - lo))
    return values


def examples(times, runners):
    for station in STATIONS:
        stamps = times[station]
        if len(stamps) < runners / 2:
            continue
        for minute in range(FIRST, LAST + 1, 5):
            actual = bisect_left(stamps, (minute + 15) * 60) - bisect_left(
                stamps, minute * 60
            )
            yield features(times, station, minute), actual


def estimate(weights, inputs):
    return max(0, round(float(np.dot(weights, inputs))))


def activate(db, version, reason):
    db.execute(
        """
        INSERT INTO registry VALUES (1,%s) ON CONFLICT(id) DO UPDATE SET version=excluded.version
        WHERE registry.version<>excluded.version
    """,
        (version,),
    )
    if db.rowcount:
        db.execute(
            "INSERT INTO model_changes(version,reason) VALUES (%s,%s)",
            (version, reason),
        )


def validate(weights, validation):
    predicted = np.array([estimate(weights, x) for x, _ in validation])
    actual = np.array([y for _, y in validation])
    warnings = predicted > DEFAULT_CAPACITY
    overloaded = actual > DEFAULT_CAPACITY
    hits = int(np.sum(warnings & overloaded))
    return {
        "mae": float(np.mean(abs(predicted - actual))),
        "recall": hits / max(int(overloaded.sum()), 1),
        "precision": hits / max(int(warnings.sum()), 1),
        "missed": int(np.sum(overloaded & ~warnings)),
    }


def train(version, source="manual"):
    cutoff = {"route-v1": 2019, "route-v2": 2023}[version]
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(902)")
        db.execute("SELECT pg_advisory_xact_lock_shared(901)")
        started = time.monotonic()
        db.execute(
            """
            SELECT year,runners FROM seasons WHERE usable AND (year<=%s OR year=2024)
            ORDER BY year
        """,
            (cutoff,),
        )
        sizes = {r["year"]: r["runners"] for r in db.fetchall()}
        years = [y for y in sizes if y <= cutoff]
        if not years or 2024 not in sizes:
            raise ValueError("Missing training or validation seasons")
        db.execute(
            """
            SELECT year,bib,station,elapsed FROM archive WHERE year=ANY(%s)
            ORDER BY year,bib,station
        """,
            (list(sizes),),
        )
        archive = defaultdict(list)
        digest = hashlib.sha256(json.dumps(sizes).encode())
        for row in db.fetchall():
            digest.update(
                json.dumps(list(row.values()), separators=(",", ":")).encode()
            )
            archive[row["year"]].append(row)
        fingerprint = digest.hexdigest()
        db.execute(
            """
            SELECT e.version, e.fingerprint, m.validation_mae,m.samples,r.version AS active
            FROM experiments e JOIN models m USING(version) CROSS JOIN registry r
            WHERE e.version LIKE %s ORDER BY e.id DESC LIMIT 1
        """,
            (version + "%",),
        )
        latest = db.fetchone()
        if latest and source != "manual" and latest["fingerprint"] == fingerprint:
            return {**latest, "skipped": True}

        samples = []
        for year in years:
            samples.extend(examples(station_times(archive[year]), sizes[year]))
        validation = list(examples(station_times(archive[2024]), sizes[2024]))
        x, y = map(np.asarray, zip(*samples))
        if version == "route-v1":
            demo = [30.0] + [0.0] * (x.shape[1] - 1)
            db.execute(
                """
                INSERT INTO models(version,weights,years,samples,validation_mae)
                VALUES ('demo-30',%s,ARRAY[]::integer[],0,%s)
                ON CONFLICT(version) DO UPDATE SET weights=excluded.weights,validation_mae=excluded.validation_mae
            """,
                (demo, validate(demo, validation)["mae"]),
            )
        penalty = np.eye(x.shape[1]) * PENALTY
        penalty[0, 0] = 0
        weights = np.linalg.solve(x.T @ x + penalty, x.T @ y).tolist()
        metrics = validate(weights, validation)
        error = metrics["mae"]
        duration = round((time.monotonic() - started) * 1000)
        candidate = version == "route-v2"
        db.execute("SELECT * FROM models WHERE version=%s", (version,))
        previous = db.fetchone()
        if previous and (
            not np.allclose(previous["weights"], weights)
            or previous["years"] != years
            or previous["samples"] != len(samples)
            or abs(previous["validation_mae"] - error) > 1e-8
        ):
            version += "-" + fingerprint[:10]
        db.execute(
            """
            INSERT INTO models(version,weights,years,samples,validation_mae) VALUES (%s,%s,%s,%s,%s)
            ON CONFLICT(version) DO NOTHING
        """,
            (version, weights, years, len(samples), error),
        )
        db.execute(
            "SELECT version,validation_mae FROM registry JOIN models USING(version) WHERE id=1"
        )
        current = db.fetchone()
        if not current or not current["version"].startswith("route-"):
            decision = "Первая версия"
            activate(db, version, decision)
        elif current["version"] == version:
            decision = "Версия уже активна"
            db.execute(
                """
                INSERT INTO model_changes(version,reason)
                SELECT %s,'Активна до подключения MLflow'
                WHERE NOT EXISTS (SELECT 1 FROM model_changes)
            """,
                (version,),
            )
        elif candidate and error < current["validation_mae"]:
            decision = "MAE ниже, чем у " + current["version"]
            activate(db, version, decision)
        else:
            decision = (
                "MAE не улучшилась" if candidate else "Базовая версия для сравнения"
            )
        db.execute(
            """
            INSERT INTO experiments(version,fingerprint,duration_ms,source,metrics,decision)
            VALUES (%s,%s,%s,%s,%s,%s)
        """,
            (version, fingerprint, duration, source, Json(metrics), decision),
        )
        db.execute("SELECT version FROM registry WHERE id=1")
        return {
            "trained": version,
            "active": db.fetchone()["version"],
            "validation_mae": error,
            "samples": len(samples),
            "decision": decision,
        }
