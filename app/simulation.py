from typing import Literal

Scenario = Literal[
    "normal", "offline", "delay", "duplicates", "surge", "slow", "weak", "pause"
]
WINDOW = 30


def batch(db, run, lower, upper):
    scenario = run["scenario"]
    lookback = {"offline": WINDOW, "delay": 20, "slow": 9}.get(
        scenario, 5 if run["delayed"] else 0
    )
    db.execute(
        """
        SELECT bib,station,elapsed,
            CASE WHEN %s AND station='michigan' AND left(md5(bib),1) IN ('1','2','3')
                THEN 300 ELSE 0 END AS lag
        FROM archive WHERE year=%s AND elapsed >= %s AND elapsed < %s
        ORDER BY elapsed,station,bib
    """,
        (run["delayed"], run["year"], lower - lookback * 60, upper),
    )
    start = (run["scenario_start"] or 0) * 60
    end = start + WINDOW * 60
    marks = []
    for row in db.fetchall():
        stamp = row["elapsed"]
        received = stamp + row.pop("lag")
        affected = row["station"] == run["scenario_station"] and start <= stamp < end
        if affected and scenario == "offline":
            received = end
        if affected and scenario == "delay":
            received += 1200
        if (
            scenario == "slow"
            and row["station"] == run["scenario_station"]
            and stamp >= start
        ):
            received = stamp + round(min(stamp - start, 21 * 60) * 3 / 7)
            row["elapsed"] = received
        if lower <= received < upper:
            marks.append(row)
            if affected and scenario == "surge":
                marks.append({**row, "bib": "extra-" + row["bib"]})
    return marks


def close_windows(db, run, minute):
    db.execute(
        """
        UPDATE forecasts f SET actual=(SELECT count(*) FROM observations o
            WHERE o.run_id=f.run_id AND o.station=f.station AND elapsed >= f.minute*60
            AND elapsed < (f.minute+15)*60)
        WHERE f.run_id=%(id)s AND f.actual IS NULL AND f.minute+15<=%(now)s
            AND CASE
                WHEN %(delayed)s AND f.station='michigan' THEN f.minute+20
                WHEN f.station=%(scenario_station)s AND f.minute+15>%(scenario_start)s
                        AND f.minute<%(end)s THEN
                    CASE %(scenario)s
                        WHEN 'offline' THEN %(end)s+5
                        WHEN 'delay' THEN least(f.minute+15,%(end)s)+20
                        ELSE f.minute+15 END
                ELSE f.minute+15 END <= %(now)s
    """,
        {**run, "now": minute, "end": (run["scenario_start"] or 0) + WINDOW},
    )


def compare_models(db, run_id):
    db.execute(
        """
        SELECT count(DISTINCT minute) AS windows, avg(abs(estimate-actual)) AS weak_mae,
               avg(abs(baseline-actual)) AS baseline_mae
        FROM forecasts WHERE run_id=%s AND baseline IS NOT NULL AND actual IS NOT NULL
    """,
        (run_id,),
    )
    return db.fetchone()


def report(db, run):
    if run["scenario"] == "normal":
        return None
    start = run["scenario_start"]
    minute = run["minute"]
    end = start + WINDOW
    station = run["scenario_station"]
    db.execute(
        """
        SELECT (SELECT count(*) FROM archive WHERE year=%s AND station=%s
                     AND elapsed >= %s AND elapsed < %s) AS reference,
               (SELECT count(*) FROM observations WHERE run_id=%s AND station=%s
                     AND elapsed >= %s AND elapsed < %s) AS observed,
               (SELECT count(*) FROM forecasts WHERE run_id=%s AND station=%s
                     AND minute+15<=%s AND actual IS NULL) AS pending,
               greatest((SELECT extract(epoch FROM blocked_until-now()) FROM runs WHERE id=%s),0) AS wait
    """,
        (
            run["year"],
            station,
            start * 60,
            min(end, minute) * 60,
            run["id"],
            station,
            start * 60,
            min(end, minute) * 60,
            run["id"],
            station,
            minute,
            run["id"],
        ),
    )
    values = db.fetchone()
    reference = values["reference"]
    values["drift"] = (
        reference >= 5 and abs(values["observed"] - reference) / reference >= 0.2
    )
    values["end"] = end
    values["waiting"] = run["scenario"] in (
        "offline",
        "delay",
    ) and start < minute < end + (5 if run["scenario"] == "offline" else 20)
    values["lag"] = (run["sent"] - minute) // 5
    if run["scenario"] == "weak":
        values.update(compare_models(db, run["id"]))
    return values
