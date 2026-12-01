"""The `controller-contract.json` CRUD2Controller writes next to the controllers it generates (version 1): what
each operation of each controller is, the errors it raises, how an update takes its changes and the field each
lookup goes by. It goes with the code, which gives the signatures
(web: core/importers/contract/controllerContract.ts)."""

from __future__ import annotations

import json

from ...analysis.analyze import count_pending

KINDS = {"create", "get", "list", "update", "delete", "find", "listByParent", "link", "unlink", "custom"}
ERROR_KINDS = {"notFound", "conflict", "validation"}
UPDATE_STYLES = {"patch", "optional", "full", "partial"}
ROLES = {"key", "body", "filter", "paging", "other"}
FIELD_KINDS = {"string", "integer", "number", "decimal", "boolean", "date", "datetime", "uuid", "array", "object"}
PAGING = {"offset", "cursor", "page", "none"}
LANGUAGES = {"python", "java", "csharp", "php", "typescript"}


def _objects(value) -> list[dict]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _text(value) -> str | None:
    return value if isinstance(value, str) else None


def _strings(value) -> list[str]:
    return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []


def _kind(value) -> str | None:
    return value if isinstance(value, str) and value in FIELD_KINDS else None


def _parameter(value: dict) -> dict | None:
    name = _text(value.get("name"))
    if not name:
        return None
    role = value.get("role")
    parameter = {
        "name": name,
        "role": role if isinstance(role, str) and role in ROLES else "other",
        "type": _text(value.get("type")),
        "kind": _kind(value.get("kind")),
        "optional": value.get("optional") is True,
    }
    field = _text(value.get("field"))
    if field:
        parameter["field"] = field
    return parameter


def _operation(value: dict) -> dict | None:
    name = _text(value.get("name"))
    kind = value.get("kind")
    if not name or not isinstance(kind, str) or kind not in KINDS:
        return None
    returns = value.get("returns") if isinstance(value.get("returns"), dict) else {}
    operation = {
        "name": name,
        "kind": kind,
        "parameters": [parameter for parameter in map(_parameter, _objects(value.get("parameters"))) if parameter],
        "returns": {"type": _text(returns.get("type")), "shape": _text(returns.get("shape")) or "none"},
        "errors": [kind for kind in _strings(value.get("errors")) if kind in ERROR_KINDS],
        "todo": value.get("todo") is True,
    }
    updates = value.get("updates")
    if isinstance(updates, str) and updates in UPDATE_STYLES:
        operation["updates"] = updates
    return operation


def read_controller_contract(text: str, language: str | None) -> dict:
    """Reads a `controller-contract.json` of version 1 for the language of the code it goes with."""
    try:
        data = json.loads(text)
    except ValueError:
        return {"ok": False, "error": "notJson"}
    if (
        not isinstance(data, dict)
        or data.get("format") != "controller-contract"
        or not isinstance(data.get("controllers"), list)
    ):
        return {"ok": False, "error": "notContract"}
    version = data.get("version")
    if not isinstance(version, int | float) or isinstance(version, bool) or version > 1:
        return {"ok": False, "error": "newerVersion"}
    stack = data.get("stack") if isinstance(data.get("stack"), dict) else {}
    contract_language = _text(stack.get("language")) or ""
    if contract_language not in LANGUAGES:
        return {"ok": False, "error": "notContract"}
    if language and contract_language != language:
        return {"ok": False, "error": "language", "language": contract_language}
    controllers = []
    for controller in _objects(data["controllers"]):
        if not isinstance(controller.get("name"), str):
            continue
        key = controller.get("key") if isinstance(controller.get("key"), dict) else None
        controllers.append(
            {
                "name": controller["name"],
                "module": _text(controller.get("module")) or "",
                "resource": _text(controller.get("resource")),
                "key": {"fields": _strings(key.get("fields")), "type": _text(key.get("type"))} if key else None,
                "operations": [
                    operation for operation in map(_operation, _objects(controller.get("operations"))) if operation
                ],
            }
        )
    errors = [
        {"kind": error["kind"], "name": error["name"], "module": _text(error.get("module")) or ""}
        for error in _objects(data.get("errors"))
        if error.get("kind") in ERROR_KINDS and isinstance(error.get("name"), str)
    ]
    types = [
        {
            "name": type_["name"],
            "module": _text(type_.get("module")) or "",
            "fields": [
                {
                    "name": field["name"],
                    "type": _text(field.get("type")),
                    "kind": _kind(field.get("kind")),
                    "optional": field.get("optional") is True,
                }
                for field in _objects(type_.get("fields"))
                if isinstance(field.get("name"), str)
            ],
        }
        for type_ in _objects(data.get("types"))
        if isinstance(type_.get("name"), str)
    ]
    paging = data.get("paging")
    return {
        "ok": True,
        "contract": {
            "language": contract_language,
            "container": _text(stack.get("container")) or "none",
            "paging": paging if isinstance(paging, str) and paging in PAGING else "none",
            "types": types,
            "errors": errors,
            "controllers": controllers,
        },
    }


def _with_contract(resource: dict | None, controller: dict) -> dict | None:
    """The resource of a controller with what the contract says: sure when the code found the same one."""
    if not resource or not controller["resource"] or controller["resource"] != resource["name"]:
        return resource
    sure = {**resource, "confidence": "exact", "reason": "contract"}
    if not controller["key"] or not controller["key"]["fields"]:
        return sure
    fields = controller["key"]["fields"]
    field = None
    if len(fields) == 1 and resource["type"]:
        field = next((candidate for candidate in resource["type"]["fields"] if candidate["name"] == fields[0]), None)
    key_type = (field["type"] if field else None) or (resource["key"]["type"] if resource.get("key") else None)
    return {**sure, "key": {"fields": fields, "type": key_type, "confidence": "exact", "reason": "contract"}}


def apply_controller_contract(analysis: dict, contract: dict) -> dict:
    """The analysis with what the contract says: the operations it lists get its kind, `exact`, its errors, its
    update style and the fields its lookups go by. The rest is kept as the code gave it."""
    matched = 0
    components = []
    for item in analysis["components"]:
        controller = next(
            (candidate for candidate in contract["controllers"] if candidate["name"] == item["component"]["name"]), None
        )
        if not controller:
            components.append(item)
            continue
        resource = _with_contract(item["resource"], controller)
        operations = []
        for operation in item["operations"]:
            listed = next(
                (
                    candidate
                    for candidate in controller["operations"]
                    if candidate["name"] == operation["operation"]["name"]
                ),
                None,
            )
            if not listed:
                operations.append(operation)
                continue
            matched += 1
            applied = {**operation, "kind": listed["kind"], "confidence": "exact", "reasons": [{"code": "contract"}]}
            applied.pop("by", None)
            by = [
                parameter["field"]
                for parameter in listed["parameters"]
                if parameter["role"] == "filter" and parameter.get("field")
            ]
            if by:
                applied["by"] = by
            errors = []
            for kind in listed["errors"]:
                found = next((error for error in contract["errors"] if error["kind"] == kind), None) or {
                    "kind": kind,
                    "name": "",
                    "module": "",
                }
                if not any(other["kind"] == found["kind"] for other in errors):
                    errors.append(found)
            if errors:
                applied["errors"] = errors
            if listed.get("updates"):
                applied["updates"] = listed["updates"]
            operations.append(applied)
        components.append({**item, "resource": resource, "operations": operations})
    return {"analysis": {"components": components, "pending": count_pending(components)}, "matched": matched}
