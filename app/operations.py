from math import ceil

from fastapi import HTTPException
from psycopg2.extras import Json
from pydantic import BaseModel, Field

from .course import DEFAULT_CAPACITY, STATIONS


class Resources(BaseModel):
    volunteers: int = Field(2, ge=1, le=100)
    tables: int = Field(1, ge=1, le=50)
    seconds: int = Field(150, ge=10, le=900)
    water_ml: int = Field(500, ge=0, le=5000)
    portions: int = Field(1, ge=0, le=10)
    water_stock: float = Field(10, ge=0, le=10000)
    food_stock: int = Field(24, ge=0, le=10000)

    @property
    def capacity(self):
        return min(self.volunteers, self.tables * 2) * (900 // self.seconds)

    def needs(self, count):
        workers = ceil(count / (900 // self.seconds))
        tables = ceil(workers / 2)
        liters = count * self.water_ml / 1000
        food = count * self.portions
        return {
            "volunteers": workers,
            "tables": tables,
            "water": liters,
            "food": food,
            "extra_volunteers": max(0, workers - self.volunteers),
            "extra_tables": max(0, tables - self.tables),
            "extra_water": round(max(0, liters - self.water_stock), 3),
            "extra_food": max(0, food - self.food_stock),
            "queue": max(0, count - self.capacity),
        }


def backfill_incidents(db):
    db.execute("""
        WITH warnings AS (
            SELECT f.*, f.minute-5*row_number() OVER (
                PARTITION BY f.run_id,f.station ORDER BY f.minute
            ) AS streak
            FROM forecasts f JOIN runs r ON r.id=f.run_id
            WHERE r.course_wide AND f.estimate>f.capacity AND NOT EXISTS (
                SELECT 1 FROM incidents i WHERE i.run_id=f.run_id
            )
        ), episodes AS (
            SELECT run_id,station,min(minute) AS started,max(minute) AS last_seen,
                   max(estimate) AS peak,(array_agg(capacity ORDER BY estimate DESC,minute))[1] AS capacity
            FROM warnings GROUP BY run_id,station,streak
        )
        INSERT INTO incidents(run_id,station,opened,last_seen,peak,capacity,status,closed,ended)
        SELECT run_id,station,started,last_seen,peak,e.capacity,
               CASE WHEN last_seen<r.minute THEN 'closed' ELSE 'new' END,
               CASE WHEN last_seen<r.minute THEN last_seen+5 END,
               CASE WHEN last_seen<r.minute THEN last_seen+5 END
        FROM episodes e JOIN runs r ON r.id=e.run_id
    """)


def refresh_incidents(db, run_id, minute):
    db.execute(
        """
        INSERT INTO incidents(run_id,station,opened,last_seen,peak,capacity)
        SELECT f.run_id,f.station,f.minute,f.minute,f.estimate,coalesce(l.capacity,f.capacity)
        FROM forecasts f LEFT JOIN station_limits l USING(run_id,station)
        WHERE f.run_id=%s AND f.minute=%s AND f.estimate>coalesce(l.capacity,f.capacity)
        ON CONFLICT(run_id,station) WHERE ended IS NULL DO UPDATE SET
            last_seen=excluded.last_seen,peak=greatest(incidents.peak,excluded.peak),
            capacity=CASE WHEN excluded.peak>=incidents.peak THEN excluded.capacity ELSE incidents.capacity END
        WHERE incidents.status<>'closed'
    """,
        (run_id, minute),
    )
    db.execute(
        """
        UPDATE incidents i SET ended=%s,closed=coalesce(closed,%s),status='closed'
        WHERE run_id=%s AND ended IS NULL AND NOT EXISTS (
            SELECT 1 FROM forecasts f LEFT JOIN station_limits l USING(run_id,station)
            WHERE f.run_id=i.run_id AND f.station=i.station AND f.minute=%s
            AND f.estimate>coalesce(l.capacity,f.capacity)
        )
    """,
        (minute, minute, run_id, minute),
    )


def update_limit(db, run_id, minute, station, capacity, resources):
    if station not in STATIONS:
        raise HTTPException(422, "Выберите пункт питания")
    if resources:
        capacity = resources.capacity
    if not 1 <= capacity <= 500:
        raise HTTPException(
            422, "Допустимая пропускная способность от 1 до 500 человек"
        )
    settings = resources.model_dump() if resources else None
    db.execute(
        """
        INSERT INTO station_limits(run_id,station,capacity,resources) VALUES (%s,%s,%s,%s)
        ON CONFLICT(run_id,station) DO UPDATE SET capacity=excluded.capacity,resources=excluded.resources
    """,
        (run_id, station, capacity, Json(settings) if settings else None),
    )
    event = {"minute": minute, "capacity": capacity, "resources": settings}
    db.execute(
        """
        UPDATE incidents SET actions=actions || %s
        WHERE run_id=%s AND station=%s AND ended IS NULL AND status<>'closed'
          AND actions->-1 IS DISTINCT FROM %s::jsonb
    """,
        (Json([event]), run_id, station, Json(event)),
    )
    refresh_incidents(db, run_id, minute)


def plan(db, run_id, station, resources):
    db.execute(
        """
        SELECT r.minute,f.estimate,coalesce(l.capacity,%s) AS capacity
        FROM runs r LEFT JOIN forecasts f ON f.run_id=r.id AND f.minute=r.minute AND f.station=%s
        LEFT JOIN station_limits l ON l.run_id=r.id AND l.station=%s
        WHERE r.id=%s AND r.course_wide
    """,
        (DEFAULT_CAPACITY, station, station, run_id),
    )
    row = db.fetchone()
    if not row or station not in STATIONS:
        raise HTTPException(404, "Пункт или сеанс не найден")
    count = row["estimate"]
    return {
        **row,
        "planned": resources.capacity,
        "queue": max(0, count - row["capacity"]) if count is not None else None,
        "needs": resources.needs(int(count)) if count is not None else None,
    }


def incident_list(db, run_id):
    db.execute(
        """
        SELECT * FROM incidents WHERE run_id=%s
        ORDER BY status='closed',opened DESC,id DESC
    """,
        (run_id,),
    )
    return db.fetchall()


def change_incident(db, run_id, incident_id, owner, status):
    db.execute("SELECT minute FROM runs WHERE id=%s FOR UPDATE", (run_id,))
    run = db.fetchone()
    db.execute(
        "SELECT * FROM incidents WHERE id=%s AND run_id=%s FOR UPDATE",
        (incident_id, run_id),
    )
    issue = db.fetchone()
    if not issue:
        raise HTTPException(404, "Инцидент не найден")
    if issue["status"] == "closed":
        raise HTTPException(409, "Инцидент уже закрыт")
    assigned = issue["owner"] if owner is None else owner.strip() or None
    updated = status or issue["status"]
    if updated == issue["status"] and assigned == issue["owner"]:
        return issue
    minute = run["minute"]
    event = {"minute": minute, "owner": assigned, "status": updated}
    db.execute(
        """
        UPDATE incidents SET owner=%s,status=%s,closed=%s,actions=actions || %s
        WHERE id=%s RETURNING *
    """,
        (
            assigned,
            updated,
            minute if updated == "closed" else None,
            Json([event]),
            incident_id,
        ),
    )
    return db.fetchone()
