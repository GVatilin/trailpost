import json
from pathlib import Path


COURSE = json.loads(Path(__file__).with_name("course.json").read_text())
POINTS = {p["station"]: p for p in COURSE}
STATIONS = tuple(p["station"] for p in COURSE if p["kind"] == "aid")
SPLITS = tuple(p["station"] for p in COURSE if p["kind"] != "start")
FEEDS = {
    station: SPLITS[max(0, i - 2) : i + 1]
    for i, station in enumerate(SPLITS)
    if station in STATIONS
}
DEFAULT_CAPACITY = 12
