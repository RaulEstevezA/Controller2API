"""The input of the workspace, without Qt: the controllers' code, its language and CRUD2Controller's
controller-contract; and what is read from them: the surface, its analysis, the contract applied and the HTTP each
controller already declares (web: app/controllerInput.ts)."""

from __future__ import annotations

from .core.analysis.analyze import analyze_surface
from .core.analysis.http import http_of
from .core.importers.code.registry import detect_language_id, read_surface
from .core.importers.contract.controller_contract import apply_controller_contract, read_controller_contract

EMPTY_INPUT = {"text": "", "language": "auto", "contract": ""}


def _read_contract(text: str, language: str | None) -> dict:
    if text.strip() == "" or not language:
        return {"state": "empty"}
    read = read_controller_contract(text, language)
    return {"state": "read", "contract": read["contract"]} if read["ok"] else {"state": "error", "error": read}


def read_controllers(input_: dict) -> dict:
    """Reads the input. An empty text is not an error: it waits for the user."""
    return read_controller_sources([{"text": input_["text"]}], input_["language"], input_.get("contract") or "")


def read_controller_sources(sources: list[dict], chosen: str, contract_text: str) -> dict:
    """Reads several files of controllers at once, each with its name, so the types know the file they come from
    (the TypeScript and Python layers import them from there)."""
    text = "\n".join(source["text"] for source in sources)
    if text.strip() == "":
        return {"state": "empty"}
    language = detect_language_id(text) if chosen == "auto" else chosen
    result = read_surface(sources, language) if language else read_surface(sources)
    analyzed = analyze_surface(result["surface"]) if result["ok"] else None
    # The contract, when given, says what each operation it lists is: the code says the rest
    contract = _read_contract(contract_text, result["surface"]["language"] if result["ok"] else None)
    applied = (
        apply_controller_contract(analyzed, contract["contract"]) if analyzed and contract["state"] == "read" else None
    )
    analysis = applied["analysis"] if applied else analyzed
    http = (
        {
            component["name"]: http_of(component, result["surface"]["language"])
            for component in result["surface"]["components"]
        }
        if result["ok"]
        else {}
    )
    if contract["state"] == "read":
        contract_state = {
            "state": "read",
            "matched": applied["matched"] if applied else 0,
            "contract": contract["contract"],
        }
    else:
        contract_state = contract
    return {
        "state": "read",
        "language": language,
        "result": result,
        "analysis": analysis,
        "http": http,
        "contract": contract_state,
    }


def design_input_of(read: dict) -> dict | None:
    """What the design is built from, once the code is read; None while it cannot be."""
    if read["state"] != "read" or not read["result"]["ok"] or not read["analysis"]:
        return None
    return {
        "analysis": read["analysis"],
        "http": read["http"],
        "contract": read["contract"]["contract"] if read["contract"]["state"] == "read" else None,
        "typeNames": [type_["name"] for type_ in read["result"]["surface"]["types"]],
    }


def design_of(input_: dict, edits: dict) -> dict:
    """From the input of the Controllers pane and the user's edits to the design and its problems, as both versions
    run it (shared case `design.designOf`)."""
    from .core.design.design import build_design
    from .core.design.validate import check_design

    design_input = design_input_of(read_controllers(input_))
    if design_input is None:
        return {"design": None, "problems": []}
    design = build_design(design_input, edits)
    return {"design": design, "problems": check_design(design)}


def language_of_name(name: str) -> str | None:
    """The language a file is written in, by its extension; None when its name does not say."""
    extension = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return {
        "py": "python",
        "pyi": "python",
        "ts": "typescript",
        "mts": "typescript",
        "cts": "typescript",
        "java": "java",
        "cs": "csharp",
        "php": "php",
    }.get(extension)
