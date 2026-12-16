from prometheus_fastapi_instrumentator import Instrumentator


def expose_metrics(app):
    Instrumentator(
        excluded_handlers=[r"^/metrics$"],
        should_ignore_untemplated=True,
    ).instrument(app).expose(app, include_in_schema=False)
