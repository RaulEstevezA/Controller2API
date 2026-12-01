"""The whole way from the controllers' files to the HTTP layer, without Qt: read them, build the design with the
user's edits, check it and write the layer with the project settings. The window runs these steps one by one; this
function runs them at once for the cases both versions share (web: app/projectOf.ts, shared case
`generate.projectOf`)."""

from __future__ import annotations

from .controller_input import design_input_of, read_controller_sources
from .core.design.design import build_design
from .core.design.validate import check_design
from .core.generate.registry import generate_http
from .core.generate.settings import normalize_settings


def project_of(input_: dict, edits: dict, settings: dict) -> dict:
    """The files of the HTTP layer of an input, with the user's edits and settings; none while it cannot be read."""
    read = read_controller_sources(input_["sources"], input_["language"], input_["contract"])
    design_input = design_input_of(read)
    if design_input is None or read["state"] != "read" or not read["result"]["ok"]:
        return {"files": []}
    design = build_design(design_input, edits)
    written = generate_http(
        design, check_design(design), read["result"]["surface"], design_input["contract"], normalize_settings(settings)
    )
    return {"files": written["files"] if written else []}
