"""The vocabularies and examples the desktop version reads are the ones the web version wrote (shared/)."""

import json
from pathlib import Path

from controller2api.core.surface.build import VOCABULARIES
from controller2api.examples import EXAMPLES

from .conftest import SHARED_CASES

PACKAGE = Path(__file__).parents[1] / "controller2api"


def test_vocabularies_are_the_shared_ones():
    shared = json.loads((SHARED_CASES.parent / "vocabularies.json").read_text(encoding="utf-8"))
    assert VOCABULARIES == shared, "copy shared/vocabularies.json to controller2api/core/surface/"


def test_examples_are_the_shared_ones():
    shared = json.loads((SHARED_CASES.parent / "examples.json").read_text(encoding="utf-8"))
    assert shared == EXAMPLES, "copy shared/examples.json to controller2api/"


def test_data_travels_with_the_package():
    assert (PACKAGE / "core" / "surface" / "vocabularies.json").is_file()
    assert (PACKAGE / "examples.json").is_file()
