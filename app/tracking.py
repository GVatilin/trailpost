import platform
from pathlib import Path

from .common import database, logger
from .course import DEFAULT_CAPACITY
from .model import INTERVALS, PENALTY


NAME = "Trailpost"
log = logger("mlflow")


def upload(client, experiment, item):
    key = f"{item['fingerprint']}-{item['id']}"
    found = client.search_runs(
        [experiment], f"tags.training_id = '{key}'", max_results=1
    )
    if found:
        run = found[0]
    else:
        run = client.create_run(
            experiment,
            run_name=item["version"],
            tags={
                "training_id": key,
                "source": item["source"],
                "decision": item["decision"],
                "version": item["version"],
            },
        )
    run_id = run.info.run_id
    if run.info.status != "FINISHED":
        params = {
            "algorithm": "Ridge",
            "alpha": PENALTY,
            "data_sha256": item["fingerprint"],
            "train_years": item["years"],
            "validation_year": 2024,
            "history_minutes": INTERVALS,
            "upstream_stations": 2,
            "horizon_minutes": 15,
            "threshold": DEFAULT_CAPACITY,
            "samples": item["samples"],
        }
        for name, value in params.items():
            client.log_param(run_id, name, str(value))
        for name, value in {
            **item["metrics"],
            "duration_ms": item["duration_ms"],
        }.items():
            client.log_metric(run_id, name, value)
        client.log_dict(
            run_id,
            {"weights": item["weights"], "parameters": params},
            "model/ridge.json",
        )
        client.log_artifact(
            run_id, str(Path(__file__).with_name("ridge.py")), "model/code"
        )
        client.log_dict(
            run_id,
            {
                "flavors": {
                    "python_function": {
                        "loader_module": "ridge",
                        "code": "code",
                        "data": "ridge.json",
                        "python_version": platform.python_version(),
                    }
                },
                "run_id": run_id,
                "artifact_path": "model",
            },
            "model/MLmodel",
        )
        client.set_terminated(run_id)
    versions = client.search_model_versions(f"name = '{NAME}'")
    registered = next(
        (v for v in versions if v.tags.get("version") == item["version"]), None
    )
    if not registered:
        registered = client.create_model_version(
            NAME,
            run.info.artifact_uri + "/model",
            run_id=run_id,
            tags={"version": item["version"], "data_sha256": item["fingerprint"]},
        )
    with database() as db:
        db.execute(
            """
            UPDATE experiments SET tracking_id=%s,experiment_id=%s,model_number=%s WHERE id=%s
        """,
            (run_id, experiment, registered.version, item["id"]),
        )
    log.info(
        "Registered %s MLflow run=%s model=%s",
        item["version"],
        run_id,
        registered.version,
    )


def sync(stop):
    from mlflow import MlflowClient

    client = MlflowClient()
    experiment = None
    champion = None
    while not stop.is_set():
        try:
            if not experiment:
                existing = client.get_experiment_by_name(NAME)
                experiment = (
                    existing.experiment_id
                    if existing
                    else client.create_experiment(NAME)
                )
                if not client.search_registered_models(
                    filter_string=f"name = '{NAME}'"
                ):
                    client.create_registered_model(NAME)
            with database() as db:
                db.execute("""
                    SELECT e.*,m.samples,m.weights,m.years
                    FROM experiments e JOIN models m USING(version)
                    WHERE tracking_id IS NULL ORDER BY e.id LIMIT 1
                """)
                pending = db.fetchone()
                db.execute("""
                    SELECT e.model_number FROM registry r JOIN experiments e USING(version)
                    WHERE e.model_number IS NOT NULL ORDER BY e.id DESC LIMIT 1
                """)
                active = db.fetchone()
            if pending:
                upload(client, experiment, pending)
                continue
            if active and active["model_number"] != champion:
                client.set_registered_model_alias(
                    NAME, "production", active["model_number"]
                )
                champion = active["model_number"]
            stop.wait(3)
        except Exception:
            log.exception("Retrying MLflow synchronization")
            experiment = None
            stop.wait(10)
