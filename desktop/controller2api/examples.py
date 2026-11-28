"""Built-in examples, with invented data (personal_web_style UX_GUIDE.md, "Ejemplo incluido"): the same ones as the
web version, read from examples.json, which the web version writes (shared/examples.json)."""

import json
from pathlib import Path

EXAMPLES: list[dict] = json.loads((Path(__file__).parent / "examples.json").read_text(encoding="utf-8"))


def example_of(example_id: str) -> dict:
    """The example with this id."""
    return next(example for example in EXAMPLES if example["id"] == example_id)
