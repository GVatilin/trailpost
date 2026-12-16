import csv
import re
from datetime import time, timedelta
from pathlib import Path

from openpyxl import load_workbook

from .course import POINTS, SPLITS


def elapsed_seconds(value):
    if isinstance(value, time):
        return value.hour * 3600 + value.minute * 60 + value.second
    if isinstance(value, timedelta):
        return round(value.total_seconds())
    if isinstance(value, (int, float)):
        return round(value * 86400) if 0 < value < 2 else None
    match = re.match(r"^(\d{1,2}):(\d{2}):(\d{2})(?:-|$)", str(value).strip())
    if match:
        hour, minute, second = map(int, match.groups())
        return hour * 3600 + minute * 60 + second
    return None


def workbook_rows(path, year):
    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        rows = workbook.worksheets[0].values
        header = next(row for row in rows if "Bib" in row)
        bib_column = header.index("Bib")
        titles = {
            re.sub(r"[^a-z0-9]", "", str(title).lower()): i
            for i, title in enumerate(header)
        }
        aliases = {
            "finish": ("finish", "auburnfinishline"),
            "quarry": ("quarryroad", "quarryrd"),
            "rucky": ("ruckychucky", "ruckychuckynear"),
        }
        columns = []
        for station in SPLITS:
            name = re.sub(r"[^a-z0-9]", "", POINTS[station]["name"].lower())
            candidates = aliases.get(station, (name,))
            column = next(
                (
                    i
                    for title, i in titles.items()
                    if any(
                        title == key
                        or title.startswith(key + "cal")
                        or title == key + "school"
                        for key in candidates
                    )
                ),
                None,
            )
            columns.append(column)
        for row in rows:
            if row[bib_column] not in (None, ""):
                yield (
                    year,
                    str(row[bib_column]),
                    [
                        elapsed_seconds(row[i]) if i is not None else None
                        for i in columns
                    ],
                )
    finally:
        workbook.close()


def source_rows(directory=Path("data")):
    files = {
        int(p.stem[-4:]): p for p in directory.glob("wser[0-9][0-9][0-9][0-9].xlsx")
    }
    with (directory / "splits.csv").open() as source:
        for record in csv.DictReader(source):
            year = int(record["year"])
            if year not in files:
                yield (
                    year,
                    record["bib"],
                    [int(record[s]) if record[s] else None for s in SPLITS],
                )
    for year, path in sorted(files.items()):
        yield from workbook_rows(path, year)
