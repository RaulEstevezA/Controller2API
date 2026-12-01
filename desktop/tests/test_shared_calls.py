"""Every case in shared/test-cases/calls/: the arguments of a core function and the result the web version
gives for them (web/src/core/shared.test.ts writes and checks the same files)."""

import importlib
import json

import pytest

from .conftest import SHARED_CASES, as_json

# Web function → Python module and function, relative to controller2api
FUNCTIONS = {
    "words.words": "core.analysis.words.words",
    "words.singular": "core.analysis.words.singular",
    "shape.resultShape": "core.analysis.shape.result_shape",
    "registry.detectLanguage": "core.importers.code.registry.detect_language_id",
    "registry.readSurface": "core.importers.code.registry.read_surface",
    "input.readControllers": "controller_input.read_controllers",
    "design.designOf": "controller_input.design_of",
    "words.plural": "core.analysis.words.plural",
    "generate.projectOf": "project_of.project_of",
}

FILES = sorted((SHARED_CASES / "calls").glob("*.json"))


def resolve(name: str):
    module, _, function = FUNCTIONS[name].rpartition(".")
    return getattr(importlib.import_module(f"controller2api.{module}"), function)


def test_every_file_has_a_function():
    assert {path.stem for path in FILES} <= set(FUNCTIONS)


@pytest.mark.parametrize("path", FILES, ids=lambda path: path.stem)
def test_calls(path):
    function = resolve(path.stem)
    for index, case in enumerate(json.loads(path.read_text(encoding="utf-8"))):
        result = as_json(function(*case["args"]))
        assert result == case["result"], f"{path.stem} #{index}: {case['args']!r:.300}"
