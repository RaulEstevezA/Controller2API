"""The API design: the endpoints proposed for each controller, with what the user changed. It is built again from the
analysis and the user's edits every time either changes, so the edits survive a new reading of the same code and
undo or redo only keeps previous edits (web: core/design/design.ts, where the rules are explained)."""

from __future__ import annotations

import re

from ..analysis.words import camel, kebab, operation_words, plural, singular, words
from ..generate.kinds import error_kind_of

HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
ACCESS_GROUPS = ("read", "create", "update", "delete")

NO_EDITS = {"resources": {}, "endpoints": {}}

GROUP_OF = {
    "get": "read",
    "list": "read",
    "find": "read",
    "listByParent": "read",
    "create": "create",
    "update": "update",
    "link": "update",
    "unlink": "update",
    "delete": "delete",
    "custom": "custom",
}

# Parameter names and types that page a list (as CRUD2Controller reads them)
PAGING_NAMES = {
    "offset",
    "limit",
    "page",
    "size",
    "per page",
    "page size",
    "cursor",
    "after",
    "before",
    "skip",
    "take",
    "first",
}
PAGING_TYPES = {"Pageable", "PageRequest", "Sort", "CursorRequest"}
KEYED = ("get", "update", "delete", "link", "unlink")
READS = ("get", "list", "find", "listByParent")


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _key_named(name: str) -> bool:
    """Whether a parameter is named like a key (`id`, `productId`, `loan_id`, `pk`)."""
    return re.search(r"(^|\s)(id|key|pk)$", " ".join(words(name))) is not None


# Names of a value that guards a change against a concurrent one: it travels beside the key, never in it
_VERSION_NAMES = {"version", "expected version", "row version", "etag", "e tag", "revision", "if match"}


def _roles_of(
    operation: dict, kind: str, type_names: set[str], listed: list[dict] | None, key_fields: list[str] | None
) -> list[str]:
    """The role of each parameter: the contract's while the kind is the contract's, or read from the kind and types."""
    parameters = operation["operation"]["parameters"]
    if listed is not None and len(listed) == len(parameters):
        roles = [parameter["role"] for parameter in listed]
    else:
        roles = []
        for index, parameter in enumerate(parameters):
            type_ = _simple(parameter["type"]["name"]) if parameter["type"] else ""
            if type_ in PAGING_TYPES or " ".join(words(parameter["name"])) in PAGING_NAMES:
                roles.append("paging")
            elif type_ in type_names or re.match(r"^(Partial|Mapping|Record|dict|Map|Request)$", type_):
                roles.append("body")
            elif kind in KEYED and (index == 0 or (kind in ("link", "unlink") and index == 1)):
                roles.append("key")
            elif kind in ("find", "listByParent"):
                roles.append("filter")
            else:
                roles.append("other")
    if kind == "custom" and roles and roles[0] == "other" and parameters and _key_named(parameters[0]["name"]):
        roles[0] = "key"
    # A composite key (`orderId, line`): the values right after the key of a get or a delete are part of it, and so
    # are the ones between the key and the body of an update (`update(orderId, line, changes)`). The contract's key
    # says which when it has one; else any value but a version (`delete(id, version)`) is
    start = roles.index("key") + 1 if "key" in roles else 0
    if kind == "update":
        end = roles.index("body", start) if "body" in roles[start:] else -1
    else:
        end = len(roles) if kind in ("get", "delete") else -1

    def said(name: str) -> str:
        return " ".join(words(name))

    def part_of_key(name: str) -> bool:
        if key_fields:
            return any(said(field) == said(name) for field in key_fields)
        return said(name) not in _VERSION_NAMES

    if start > 0 and end > start:
        for index in range(start, end):
            if roles[index] == "other" and part_of_key(parameters[index]["name"]):
                roles[index] = "key"
    return roles


def join_path(*parts: str) -> str:
    """Joins path segments with single slashes, without a trailing one."""
    joined = "/".join(stripped for part in parts if (stripped := part.strip("/")) != "")
    return f"/{joined}"


def _default_base(resource: str | None, controller: str) -> str:
    items = words(resource if resource is not None else re.sub(r"Controller$", "", controller))
    if not items:
        return "/"
    return f"/{kebab([*items[:-1], plural(singular(items[-1]))])}"


def _parent_path(base: str, lookups: list[dict]) -> str:
    """A list by a parent: nested under the parent when the field is its key, else a lookup segment."""
    if not lookups:
        return base
    first, rest = lookups[0], lookups[1:]
    field_words = words(first["field"])
    segments = [
        item for parameter in rest for item in (f"by-{kebab(words(parameter['field']))}", f"{{{parameter['name']}}}")
    ]
    if len(field_words) > 1 and field_words[-1] == "id":
        parent = field_words[:-1]
        return join_path(kebab([*parent[:-1], plural(singular(parent[-1]))]), f"{{{first['name']}}}", base, *segments)
    return join_path(base, f"by-{kebab(field_words)}", f"{{{first['name']}}}", *segments)


def _action_of(operation: str, resource: str | None) -> str:
    own = operation_words(operation)
    resource_words = {singular(word) for word in words(resource or "")}
    kept = [word for word in own if singular(word) not in resource_words]
    return kebab(kept or own)


def _summary_of(kind: str, resource: str, by: list[str], operation: str) -> str:
    resource_words = words(resource)
    noun = " ".join(resource_words)
    # The article by the first letter: what a word sounds like is not known, so "an" goes before a vowel
    one = f"{'an' if noun[:1].lower() in 'aeiou' and noun else 'a'} {noun}"
    many = " ".join([*resource_words[:-1], plural(singular(resource_words[-1] if resource_words else noun))])
    fields = " and ".join(" ".join(words(field)) for field in by)
    said = {
        "get": f"Get {one}",
        "list": f"List {many}",
        "find": f"Find {one} by {fields}",
        "listByParent": f"List {many} by {fields}",
        "create": f"Create {one}",
        "update": f"Update {one}",
        "delete": f"Delete {one}",
        "link": f"Link {one}",
        "unlink": f"Unlink {one}",
    }.get(kind)
    if said is not None:
        return said
    text = " ".join(operation_words(operation))
    return text[0].upper() + text[1:]


def _name_of(kind: str, resource: str, by: list[str], operation: str) -> str:
    one = words(resource)
    many = [*one[:-1], plural(singular(one[-1] if one else "item"))]
    by_words = ["by", *(word for field in by for word in words(field))] if by else []
    if kind == "get":
        return camel(["get", *one])
    if kind == "list":
        return camel(["list", *many])
    if kind == "find":
        return camel(["get", *one, *by_words])
    if kind == "listByParent":
        return camel(["list", *many, *by_words])
    if kind in ("create", "update", "delete", "link", "unlink"):
        return camel([kind, *one])
    return camel(operation_words(operation))


def _status_of(kind: str, returns_nothing: bool) -> int:
    if kind == "create":
        return 201
    return 204 if returns_nothing else 200


def _method_of(kind: str, updates: str | None) -> str:
    if kind in ("create", "link", "custom"):
        return "POST"
    if kind == "update":
        return "PATCH" if updates and updates != "full" else "PUT"
    if kind in ("delete", "unlink"):
        return "DELETE"
    return "GET"


def _errors_of(operation: dict, kind: str, has_key: bool) -> list[str]:
    """The errors an operation may answer: what the contract says; else what its kind usually raises, and the errors
    its signature declares (`throws`, `@throws`) by the words of their names (`DuplicateSkuException` → conflict)."""
    if operation.get("errors"):
        return list(dict.fromkeys(error["kind"] for error in operation["errors"]))
    kinds = ["notFound"] if has_key or kind == "find" else []
    for thrown in operation["operation"].get("throws") or []:
        declared = error_kind_of(thrown["name"])
        if declared and declared not in kinds:
            kinds.append(declared)
    return kinds


def _waits(confidence: str) -> bool:
    return confidence in ("review", "conflict")


def _propose(
    controller: str, resource: str | None, base: str, operation: dict, input_: dict, http: dict | None, edit: dict
) -> dict:
    name = operation["operation"]["name"]
    decided = "kind" in edit
    kind = edit.get("kind", operation["kind"])
    contract = input_["contract"]
    listed = None
    key_fields = None
    if contract:
        controller_listed = next((item for item in contract["controllers"] if item["name"] == controller), None)
        if controller_listed:
            listed = next((item for item in controller_listed["operations"] if item["name"] == name), None)
            key_fields = (controller_listed.get("key") or {}).get("fields")
    roles = _roles_of(
        operation,
        kind,
        set(input_["typeNames"]),
        listed["parameters"] if listed and listed["kind"] == kind else None,
        key_fields,
    )
    resource_name = resource if resource is not None else re.sub(r"Controller$", "", controller)
    parameters: list[dict] = []
    body = None
    by = operation.get("by", []) if kind == operation["kind"] else []
    filter_index = 0
    read = kind in READS
    # A value beside a body of a type (`update(id, changes, version)`) cannot share its JSON object, and a DELETE has no
    # body: those values are query values
    typed_body = any(
        role == "body" and operation["operation"]["parameters"][index]["type"] for index, role in enumerate(roles)
    )
    for index, parameter in enumerate(operation["operation"]["parameters"]):
        role = roles[index]
        type_ = parameter["typeText"] or None
        optional = "default" in parameter or parameter.get("optional") is True
        if role == "key":
            parameters.append({"name": parameter["name"], "in": "path", "type": type_, "optional": False})
        elif role == "paging":
            parameters.append(
                {"name": parameter["name"], "in": "query", "type": type_, "optional": True, "paging": True}
            )
        elif role == "filter":
            field = None
            if listed and index < len(listed["parameters"]):
                field = listed["parameters"][index].get("field")
            if field is None:
                field = by[filter_index] if filter_index < len(by) else parameter["name"]
            filter_index += 1
            where = "path" if kind in ("find", "listByParent") else "query"
            parameters.append(
                {"name": parameter["name"], "in": where, "type": type_, "optional": False, "field": field}
            )
        elif role == "body" and body is None and parameter["type"]:
            body = _simple(parameter["type"]["name"])
            parameters.append({"name": parameter["name"], "in": "body", "type": type_, "optional": False})
        else:
            parameters.append(
                {
                    "name": parameter["name"],
                    "in": "query" if read or typed_body or kind == "delete" else "body",
                    "type": type_,
                    "optional": optional,
                }
            )
    keys = [parameter for parameter in parameters if parameter["in"] == "path" and "field" not in parameter]
    lookups = [parameter for parameter in parameters if parameter["in"] == "path" and "field" in parameter]
    key_path = [f"{{{parameter['name']}}}" for parameter in keys]
    if kind == "find":
        segments = [
            item
            for parameter in lookups
            for item in (f"by-{kebab(words(parameter['field']))}", f"{{{parameter['name']}}}")
        ]
        path = join_path(base, *segments)
    elif kind == "listByParent":
        path = _parent_path(base, lookups)
    elif kind == "custom":
        path = join_path(base, *key_path, _action_of(name, resource))
    else:
        path = join_path(base, *key_path)
    returns_nothing = operation["result"]["shape"] == "none"
    method = _method_of(kind, operation.get("updates"))
    status = _status_of(kind, returns_nothing)
    declared = False
    route = http["routes"].get(name) if http else None
    if route:
        method = route["method"]
        path = join_path(base, route["path"])
        declared = True
    pending = not decided and (_waits(operation["confidence"]) or (kind == "custom" and not declared))
    filters = [parameter["field"] for parameter in parameters if "field" in parameter]
    item = operation["result"]["item"]
    endpoint = {
        "id": f"{controller}.{name}",
        "operation": name,
        "kind": kind,
        "group": GROUP_OF[kind],
        "confidence": "exact" if decided else operation["confidence"],
        "reasons": operation["reasons"],
        "pending": pending,
        "included": True,
        "exposed": False,
        "method": method,
        "path": path,
        "status": status,
        "name": _name_of(kind, resource_name, filters, name),
        "summary": _summary_of(kind, resource_name, filters, name),
        "access": "default",
        "roles": [],
        "parameters": parameters,
        "body": body,
        "response": {"type": _simple(item["name"]) if item else None, "shape": operation["result"]["shape"]},
        "errors": _errors_of(operation, kind, len(keys) > 0),
        "pagination": kind in ("list", "listByParent") and "paging" in roles,
        "filters": filters,
        "declared": declared,
        "edited": [],
    }
    if operation.get("updates") and kind == "update":
        endpoint["updates"] = operation["updates"]
    edited = []
    if "included" in edit:
        endpoint["included"] = edit["included"]
        edited.append("included")
    if decided:
        edited.append("kind")
    # A verb or an access is applied when given; the rest also when empty, as the web version does
    for key in ("method", "path", "status", "access", "roles", "summary"):
        if key in edit and edit[key] is not None and (key not in ("method", "access") or edit[key]):
            endpoint[key] = edit[key]
            edited.append(key)
    endpoint["edited"] = edited
    return endpoint


def _unique_names(resources: list[dict]) -> None:
    seen: dict[str, int] = {}
    for resource in resources:
        for endpoint in resource["endpoints"]:
            count = seen.get(endpoint["name"], 0) + 1
            seen[endpoint["name"]] = count
            if count > 1:
                endpoint["name"] = f"{endpoint['name']}{count}"


def build_design(input_: dict, edits: dict) -> dict:
    """Builds the design of every controller from its analysis and the user's edits."""
    resources = []
    for item in input_["analysis"]["components"]:
        controller = item["component"]["name"]
        resource = item["resource"]["name"] if item["resource"] else None
        http = input_["http"].get(controller)
        edit = edits["resources"].get(controller, {})
        declared_base = http["base"] if http else None
        if "base" in edit:
            base = edit["base"]
        elif declared_base is not None:
            base = join_path(declared_base)
        else:
            base = _default_base(resource, controller)
        endpoints = [
            _propose(
                controller,
                resource,
                base,
                operation,
                input_,
                http,
                edits["endpoints"].get(f"{controller}.{operation['operation']['name']}", {}),
            )
            for operation in item["operations"]
        ]
        available = [group for group in ACCESS_GROUPS if any(endpoint["group"] == group for endpoint in endpoints)]
        recommended = {group: group in available for group in ACCESS_GROUPS}
        allowed = {**recommended, **edit.get("allowed", {})}
        confirmed = edit.get("confirmed") is True
        for endpoint in endpoints:
            endpoint["exposed"] = (
                confirmed
                and endpoint["included"]
                and not endpoint["pending"]
                and (endpoint["group"] == "custom" or allowed[endpoint["group"]])
            )
        resources.append(
            {
                "controller": controller,
                "resource": resource,
                "base": base,
                "baseDeclared": "base" not in edit and declared_base is not None,
                "access": {
                    "available": available,
                    "recommended": recommended,
                    "allowed": allowed,
                    "confirmed": confirmed,
                },
                "endpoints": endpoints,
            }
        )
    _unique_names(resources)
    pending = sum(1 for resource in resources if not resource["access"]["confirmed"] and resource["endpoints"]) + sum(
        1
        for resource in resources
        for endpoint in resource["endpoints"]
        if endpoint["included"] and endpoint["pending"]
    )
    return {"resources": resources, "pending": pending}


# Edits: each returns new edits, so undo and redo keep the previous ones


def edit_endpoint(edits: dict, endpoint_id: str, change: dict) -> dict:
    """Changes an endpoint; None values reset what they name to the proposal."""
    merged = {**edits["endpoints"].get(endpoint_id, {}), **change}
    for key, value in change.items():
        if value is None:
            merged.pop(key, None)
    return {**edits, "endpoints": {**edits["endpoints"], endpoint_id: merged}}


def edit_resource(edits: dict, controller: str, change: dict) -> dict:
    """Changes a resource: its base path, what the API may do, or its confirmation."""
    current = edits["resources"].get(controller, {})
    merged = {**current, **change, "allowed": {**current.get("allowed", {}), **change.get("allowed", {})}}
    if not merged["allowed"]:
        del merged["allowed"]
    if "base" in change and change["base"] is None:
        del merged["base"]
    return {**edits, "resources": {**edits["resources"], controller: merged}}


def reset_endpoint(edits: dict, endpoint_id: str) -> dict:
    """Forgets every change of an endpoint."""
    endpoints = {key: value for key, value in edits["endpoints"].items() if key != endpoint_id}
    return {**edits, "endpoints": endpoints}
