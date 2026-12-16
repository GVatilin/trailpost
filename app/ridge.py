import json
from pathlib import Path

import numpy as np


class Ridge:
    def __init__(self, weights):
        self.weights = np.asarray(weights)

    def predict(self, data):
        values = np.asarray(data) @ self.weights
        return np.maximum(0, np.rint(values)).astype(int)


def _load_pyfunc(path):
    return Ridge(json.loads(Path(path).read_text())["weights"])
