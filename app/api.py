import json
import threading
from contextlib import asynccontextmanager
from typing import Annotated, Literal
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import FastAPI, HTTPException, Path, Query
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import operations, simulation
from .common import FINISH, LAST, database
from .course import COURSE, DEFAULT_CAPACITY, POINTS, STATIONS
from .metrics import expose_metrics
from .replay import log, publish


@asynccontextmanager
async def lifespan(app):
    with database() as db:
        db.execute("""
            INSERT INTO runs(year,target) SELECT 2024,720 WHERE NOT EXISTS(SELECT 1 FROM runs WHERE course_wide)
        """)
    stop = threading.Event()
    sender = threading.Thread(target=publish, args=(stop,), daemon=True)
    sender.start()
    yield
    stop.set()
    sender.join(timeout=8)


app = FastAPI(title="Trailpost · Пульт трассы", version="1.0", lifespan=lifespan)
expose_metrics(app)


class NewRun(BaseModel):
    delayed: bool = False
    year: Literal[2024, 2025] = 2024
    start: int = Field(default=720, ge=0, le=LAST, multiple_of=5)
    scenario: simulation.Scenario = "normal"
    station: str = "devils_thumb"


class Controls(BaseModel):
    playing: bool | None = None
    speed: Literal[60, 300, 600] | None = None
    capacity: int | None = Field(default=None, ge=1, le=500)
    station: str = "foresthill"
    resources: operations.Resources | None = None
    advance: bool = False


class IncidentUpdate(BaseModel):
    status: Literal["acknowledged", "closed"] | None = None
    owner: str | None = Field(default=None, max_length=80)


@app.get("/api/runs")
def runs():
    with database() as db:
        db.execute(
            "SELECT id,year,minute,playing,created_at,course_wide,scenario FROM runs ORDER BY id DESC"
        )
        return db.fetchall()


@app.post("/api/runs", status_code=201)
def create(request: NewRun):
    experiment = request.scenario != "normal"
    if experiment and (
        request.station not in STATIONS or request.delayed or request.start > 1740
    ):
        raise HTTPException(
            422,
            "Укажите пункт питания и начало сценария до 29:00 без дополнительной задержки",
        )
    with database() as db:
        db.execute("SELECT pg_advisory_xact_lock(903)")
        db.execute("UPDATE runs SET playing=false WHERE playing")
        db.execute(
            """INSERT INTO runs(year,target,delayed,scenario,scenario_station,scenario_start)
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
            (
                request.year,
                request.start + simulation.WINDOW if experiment else request.start,
                request.delayed,
                request.scenario,
                request.station if experiment else None,
                request.start if experiment else None,
            ),
        )
        run_id = db.fetchone()["id"]
    log.info("Created replay run=%s year=%s", run_id, request.year)
    return {"id": run_id}


@app.patch("/api/runs/{run_id}")
def control(run_id: int, request: Controls):
    with database() as db:
        db.execute("SELECT * FROM runs WHERE id=%s FOR UPDATE", (run_id,))
        run = db.fetchone()
        if not run:
            raise HTTPException(404, "Сеанс не найден")
        if not run["course_wide"]:
            raise HTTPException(409, "Архивный сеанс доступен для просмотра")
        if request.resources or request.capacity is not None:
            operations.update_limit(
                db,
                run_id,
                run["minute"],
                request.station,
                request.capacity,
                request.resources,
            )
        if request.advance:
            db.execute(
                "UPDATE runs SET target=least(greatest(target,sent,minute)+30,%s) WHERE id=%s",
                (FINISH + (5 if run["delayed"] else 0), run_id),
            )
        db.execute(
            """
            UPDATE runs SET playing=coalesce(%s,playing) AND sent < %s+(CASE WHEN delayed THEN 5 ELSE 0 END),
                speed=coalesce(%s,speed),next_tick=now() WHERE id=%s
        """,
            (request.playing, FINISH, request.speed, run_id),
        )
    return {"id": run_id}


@app.post("/api/runs/{run_id}/plan/{station}")
def preview(run_id: int, station: str, request: operations.Resources):
    with database() as db:
        return operations.plan(db, run_id, station, request)


@app.patch("/api/runs/{run_id}/incidents/{incident_id}")
def change_incident(run_id: int, incident_id: int, request: IncidentUpdate):
    with database() as db:
        return operations.change_incident(
            db, run_id, incident_id, request.owner, request.status
        )


@app.get("/api/dashboard")
def dashboard(run_id: int | None = Query(None, ge=1), station: str = "foresthill"):
    if station not in POINTS:
        raise HTTPException(404, "Пункт не найден")
    with database() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        db.execute(
            "SELECT * FROM runs WHERE id=coalesce(%s,(SELECT max(id) FROM runs))",
            (run_id,),
        )
        run = db.fetchone()
        if not run:
            raise HTTPException(404, "Сеанс не найден")
        db.execute(
            """
            SELECT minute,estimate,actual,version,capacity FROM forecasts
            WHERE run_id=%s AND station=%s ORDER BY minute
        """,
            (run["id"], station),
        )
        history = db.fetchall()
        db.execute(
            """
            SELECT station,count(*) AS total,count(*) FILTER(WHERE elapsed >= %s) AS recent
            FROM observations WHERE run_id=%s GROUP BY station
        """,
            ((run["minute"] - 15) * 60, run["id"]),
        )
        counts = {r["station"]: r for r in db.fetchall()}
        db.execute(
            "SELECT station,estimate,version FROM forecasts WHERE run_id=%s AND minute=%s",
            (run["id"], run["minute"]),
        )
        current = {r["station"]: r for r in db.fetchall()}
        db.execute(
            "SELECT station,capacity,resources FROM station_limits WHERE run_id=%s",
            (run["id"],),
        )
        limits = {r["station"]: r for r in db.fetchall()}
        db.execute("SELECT runners FROM seasons WHERE year=%s", (run["year"],))
        runners = db.fetchone()["runners"]
        stations = []
        test = simulation.report(db, run)
        for point in COURSE:
            key = point["station"]
            available = run["course_wide"] or key in (
                "el_dorado",
                "michigan",
                "foresthill",
            )
            observed = counts.get(key, {})
            forecast = current.get(key, {})
            capacity = (
                limits.get(key, {}).get("capacity", DEFAULT_CAPACITY)
                if point["kind"] == "aid" and run["course_wide"]
                else None
            )
            if key == "foresthill" and not run["course_wide"]:
                capacity = run["capacity"]
            value = forecast.get("estimate")
            stations.append(
                {
                    **point,
                    "total": observed.get("total", 0)
                    if available and key != "start"
                    else None,
                    "recent": observed.get("recent", 0)
                    if available and key != "start"
                    else None,
                    "estimate": value,
                    "version": forecast.get("version"),
                    "capacity": capacity,
                    "resources": limits.get(key, {}).get("resources"),
                    "incomplete": bool(
                        test and test["waiting"] and key == run["scenario_station"]
                    ),
                    "overloaded": value is not None
                    and capacity is not None
                    and value > capacity,
                }
            )
        run["finish"] = FINISH + (5 if run["delayed"] else 0)
        run["runners"] = runners
        db.execute("SELECT version FROM registry WHERE id=1")
        active = db.fetchone()["version"]
        return {
            "run": run,
            "incidents": operations.incident_list(db, run["id"]),
            "simulation": test,
            "defaults": operations.Resources().model_dump(),
            "history": history,
            "station": station,
            "stations": stations,
            "active": active,
        }


@app.get("/api/models")
def versions():
    with database() as db:
        db.execute("""
            SELECT m.version,m.years,m.samples,m.validation_mae,m.trained_at,
                   m.version=r.version AS active FROM models m CROSS JOIN registry r
            WHERE m.version LIKE 'route-%' ORDER BY m.version
        """)
        versions = db.fetchall()
        db.execute("SELECT * FROM experiments ORDER BY id DESC LIMIT 100")
        experiments = db.fetchall()
        db.execute("SELECT * FROM model_changes ORDER BY id DESC LIMIT 30")
        changes = db.fetchall()
        db.execute("SELECT * FROM seasons ORDER BY year")
        return {
            "versions": versions,
            "experiments": experiments,
            "changes": changes,
            "seasons": db.fetchall(),
            "stations": [POINTS[s]["name"] for s in STATIONS],
        }


def model_request(path):
    try:
        with urlopen(
            Request(f"http://inference:8000/{path}", method="POST"), timeout=60
        ) as response:
            return json.load(response)
    except HTTPError as error:
        raise HTTPException(error.code, "Запрос к модели отклонён") from error
    except (TimeoutError, URLError) as error:
        raise HTTPException(503, "Сервис модели временно недоступен") from error


@app.post("/api/models/train")
def train():
    return model_request("models/train")


@app.post("/api/models/{version}/activate")
def activate(version: Annotated[str, Path(pattern=r"^route-v[12](-[a-f0-9]{10})?$")]):
    return model_request(f"models/{version}/activate")


app.mount("/", StaticFiles(directory="static", html=True), name="frontend")
