"""The OpenAPI 3.1 contract of the HTTP layer, built from its plan, the same for every framework: what each endpoint
takes and answers, its errors as problem details (RFC 9457), and who may call it. Written as JSON, which both versions
write the same way (web: core/openapi/build.ts)."""

from __future__ import annotations

import re

from ..generate.samples import json_name
from ..generate.text import to_json

_STATUS_OF = {"notFound": "404", "conflict": "409", "validation": "422"}

_DESCRIPTION = {
    "200": "OK",
    "201": "Created",
    "204": "No content",
    "400": "The request is not valid: malformed JSON, a wrong type, an unknown field or a missing value",
    "401": "No valid credentials",
    "403": "The credentials do not allow it",
    "404": "Not found",
    "409": "It conflicts with the current state",
    "413": "The body is too large",
    "422": "The values break a rule",
}


def _schema_of(kind: str | None, type_: str | None, known: set[str]) -> dict:
    """The schema of a kind; a type of the input is a reference to its schema."""
    match = re.search(r"[<\[]\s*([A-Za-z_][\w.]*)", type_) if type_ else None
    inner = match.group(1).split(".")[-1] if match else None
    if kind == "string":
        return {"type": "string"}
    if kind == "integer":
        return {"type": "integer"}
    if kind in ("number", "decimal"):
        return {"type": "number"}
    if kind == "boolean":
        return {"type": "boolean"}
    if kind == "date":
        return {"type": "string", "format": "date"}
    if kind == "datetime":
        return {"type": "string", "format": "date-time"}
    if kind == "uuid":
        return {"type": "string", "format": "uuid"}
    if kind == "array":
        return {"type": "array", "items": {"$ref": f"#/components/schemas/{inner}"} if inner and inner in known else {}}
    if kind == "object":
        name = re.split(r"[.\\]", re.sub(r"\?$", "", type_))[-1] if type_ else None
        return {"$ref": f"#/components/schemas/{name}"} if name and name in known else {"type": "object"}
    return {}


def _property_of(field: dict, plan: dict, known: set[str]) -> dict:
    """The schema of a field; with the validation of the DTO's rules, with its lengths, range and format too."""
    schema = _schema_of(field["kind"], field["type"], known)
    rules = field.get("rules")
    if not rules or plan["settings"]["validation"] != "rules":
        return schema
    schema = dict(schema)
    for key in ("minLength", "maxLength", "minimum", "maximum"):
        if rules.get(key) is not None:
            schema[key] = rules[key]
    if rules.get("email"):
        schema["format"] = "email"
    return schema


def _object_schema(fields: list[dict], plan: dict, known: set[str], closed: bool) -> dict:
    schema: dict = {
        "type": "object",
        "properties": {json_name(plan, field["name"]): _property_of(field, plan, known) for field in fields},
    }
    required = [json_name(plan, field["name"]) for field in fields if not field["optional"]]
    if required:
        schema["required"] = required
    if closed:
        schema["additionalProperties"] = False
    return schema


def _problem_response(status: str) -> dict:
    return {
        "description": _DESCRIPTION[status],
        "content": {"application/problem+json": {"schema": {"$ref": "#/components/schemas/Problem"}}},
    }


def _page_schema(page: dict) -> dict:
    """A value that pages a list: an integer with its limits, and what it is when it is left out."""
    schema: dict = {"type": "integer", "minimum": page["minimum"]}
    if page["maximum"] is not None:
        schema["maximum"] = page["maximum"]
    schema["default"] = page["fallback"]
    return schema


def _parameter_of(value: dict, known: set[str]) -> dict:
    """A value of the path or the query; a paging one says its default and its limits."""
    parameter: dict = {
        "name": value["name"],
        "in": value["in"],
        "required": value["in"] == "path" or not value["optional"],
    }
    page = value.get("page")
    if page and page["maximum"] is not None:
        parameter["description"] = f"A larger value is taken as {page['maximum']}."
    parameter["schema"] = _page_schema(page) if page else _schema_of(value["kind"], value["type"], known)
    return parameter


def _operation_of(endpoint: dict, plan: dict, known: set[str]) -> dict:
    closed = plan["settings"]["validation"] != "none"
    operation: dict = {"operationId": endpoint["name"], "summary": endpoint["summary"]}
    parameters = [_parameter_of(value, known) for value in endpoint["arguments"] if value["in"] != "body"]
    if parameters:
        operation["parameters"] = parameters
    body = endpoint["body"]
    if body:
        schema = (
            _schema_of("object", body["type"], known)
            if "type" in body
            else _object_schema(body["fields"], plan, known, closed)
        )
        operation["requestBody"] = {"required": True, "content": {"application/json": {"schema": schema}}}
    responses: dict = {}
    status = str(endpoint["status"])
    response = endpoint["response"]
    if response:
        if response["kind"] == "object" or not response["kind"]:
            one = _schema_of("object", response["type"], known)
        else:
            one = _schema_of(response["kind"], response["type"], known)
        responses[status] = {
            "description": _DESCRIPTION.get(status, "OK"),
            "content": {"application/json": {"schema": {"type": "array", "items": one} if response["many"] else one}},
        }
    else:
        responses[status] = {"description": _DESCRIPTION.get(status, "OK")}
    answers = {"400"}
    if body:
        answers.add("413")
    if endpoint["access"] != "public":
        answers.add("401")
    if endpoint["access"] == "roles":
        answers.add("403")
    for kind in endpoint["errors"]:
        answers.add(_STATUS_OF[kind])
    if body and plan["settings"]["validation"] == "rules":
        answers.add("422")
    for code in sorted(answers):
        responses[code] = _problem_response(code)
    # JavaScript orders the keys that are integers (every status) by their value
    operation["responses"] = dict(sorted(responses.items(), key=lambda item: int(item[0])))
    if endpoint["access"] != "public":
        operation["security"] = [{"bearer" if plan["settings"]["auth"] == "jwt" else "apiKey": []}]
    elif plan["settings"]["auth"] != "none":
        operation["security"] = []
    return operation


def build_open_api(plan: dict, title: str) -> dict:
    """The OpenAPI document of a plan."""
    known = {type_["name"] for type_ in plan["types"]}
    closed = plan["settings"]["validation"] != "none"
    paths: dict = {}
    for resource in plan["resources"]:
        for endpoint in resource["endpoints"]:
            paths.setdefault(endpoint["fullPath"], {})[endpoint["method"].lower()] = _operation_of(
                endpoint, plan, known
            )
    schemas: dict = {type_["name"]: _object_schema(type_["fields"], plan, known, closed) for type_ in plan["types"]}
    schemas["Problem"] = {
        "type": "object",
        "properties": {
            "type": {"type": "string"},
            "title": {"type": "string"},
            "status": {"type": "integer"},
            "detail": {"type": "string"},
        },
        "required": ["title", "status"],
    }
    components: dict = {"schemas": schemas}
    if plan["settings"]["auth"] == "apiKey":
        components["securitySchemes"] = {"apiKey": {"type": "apiKey", "in": "header", "name": "X-API-Key"}}
    if plan["settings"]["auth"] == "jwt":
        components["securitySchemes"] = {"bearer": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}}
    return {"openapi": "3.1.0", "info": {"title": title, "version": "1.0.0"}, "paths": paths, "components": components}


def open_api_text(document: dict) -> str:
    """The document as the file `openapi.json` holds it."""
    return to_json(document, 2) + "\n"
