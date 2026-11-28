"""What each operation of a component does: create, get, list, update, delete, find by a field, list by a
parent, link, unlink, or something of its own. The name and the signature are read separately, and how they
agree gives the confidence (web: core/analysis/operations.ts)."""

from __future__ import annotations

import re

from .shape import result_shape
from .words import camel, operation_words, singular, words

# First words that say what an operation does; `save` stores a new or a changed row: read as `create`
VERBS = {
    "create": "create", "add": "create", "insert": "create", "save": "create", "register": "create",
    "persist": "create", "store": "create", "get": "get", "find": "get", "fetch": "get", "read": "get",
    "load": "get", "retrieve": "get",
    "list": "list", "search": "list", "browse": "list", "all": "list", "paginate": "list", "update": "update",
    "edit": "update", "patch": "update", "modify": "update", "change": "update", "replace": "update",
    "delete": "delete", "remove": "delete", "destroy": "delete", "erase": "delete", "purge": "delete",
}  # fmt: skip

# Result shapes each kind may return
SHAPES = {
    "create": ["one", "none"],
    "get": ["one", "optional"],
    "find": ["one", "optional"],
    "list": ["many", "page"],
    "listByParent": ["many", "page"],
    "update": ["one", "none", "optional"],
    "delete": ["none", "one", "optional"],
    "link": ["none", "one", "optional"],
    "unlink": ["none", "one", "optional"],
}

# Verbs that, naming another resource and taking two keys, add or remove a link between both
LINK_VERBS = {
    "add": "link", "attach": "link", "link": "link", "assign": "link",
    "remove": "unlink", "detach": "unlink", "unlink": "unlink", "unassign": "unlink",
}  # fmt: skip


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _by_fields(rest: list[str]) -> list[str]:
    """The fields named after `by`: `findByCategoryIdAndStatus` gives `categoryId` and `status`."""
    if "by" not in rest:
        return []
    after = rest[rest.index("by") + 1 :]
    fields: list[list[str]] = [[]]
    for index, word in enumerate(after):
        # `OrderBy` of Spring Data derived queries sorts; it names no field
        if word == "order" and index + 1 < len(after) and after[index + 1] == "by":
            break
        if word in ("and", "or"):
            fields.append([])
        else:
            fields[-1].append(word)
    return [camel(field) for field in fields if field]


def _is_key(parameter: dict, resource: dict | None) -> bool:
    """Whether a parameter is the resource's key: its key type, or a name that ends in `id`."""
    key = resource.get("key") if resource else None
    key_type = key.get("type") if key else None
    if key_type and parameter["type"] and _simple(parameter["type"]["name"]) == _simple(key_type["name"]):
        return True
    parameter_words = words(parameter["name"])
    return (bool(parameter_words) and parameter_words[-1] == "id") or (
        parameter["name"] in key["fields"] if key else False
    )


def _kind_from_name(operation: dict, resource: dict | None) -> dict | None:
    """The kind the name of an operation says, with the fields it looks rows up by."""
    items = operation_words(operation["name"])
    # Django's asynchronous queries: aget, acreate
    if (
        operation["origin"] == "inherited"
        and len(items) == 1
        and re.match(r"^a[a-z]+$", items[0])
        and items[0][1:] in VERBS
    ):
        items = [items[0][1:]]
    verb = items[0] if items else ""
    kind = VERBS.get(verb)
    if not kind:
        return None
    rest = items[1:]
    by = _by_fields(rest)
    resource_words = [singular(word) for word in words(resource["name"])] if resource else []
    if kind in ("get", "list"):
        if "all" in rest or kind == "list":
            return {"kind": "list", "verb": verb, "by": by}
        if by:
            key = resource.get("key") if resource else None
            key_fields = key["fields"] if key else []
            is_key_lookup = len(by) == 1 and (
                by[0] == "id" or by[0] in key_fields or by[0] == camel([*resource_words, "id"])
            )
            return {"kind": "get" if is_key_lookup else "find", "verb": verb, "by": [] if is_key_lookup else by}
        # `getProducts`: the plural of the resource names many of them
        last = rest[-1] if rest else None
        if last and last != singular(last) and singular(last) in resource_words:
            return {"kind": "list", "verb": verb, "by": by}
        return {"kind": "get", "verb": verb, "by": by}
    return {"kind": kind, "verb": verb, "by": by}


def _fits(kind: str, operation: dict, result: dict, resource: dict | None) -> bool:
    """Whether the signature fits the kind: the shape of the result and the parameters it needs."""
    if result["shape"] not in SHAPES[kind]:
        return False
    parameters = [
        parameter
        for parameter in operation["parameters"]
        if not re.match(
            r"^(CancellationToken|Pageable|Sort)$", _simple(parameter["type"]["name"] if parameter["type"] else "")
        )
    ]
    if kind == "get":
        has_key = resource is not None and resource.get("key")
        return len(parameters) >= 1 and (not has_key or _is_key(parameters[0], resource))
    if kind in ("link", "unlink"):
        return len(parameters) >= 2
    if kind in ("create", "find", "update", "delete"):
        return len(parameters) >= 1
    return True


def _typed(operation: dict) -> bool:
    """Whether the code gives types to read the signature with (Python without hints does not)."""
    return operation["returns"] is not None or any(
        parameter["type"] is not None for parameter in operation["parameters"]
    )


def _resolve_field(field: str, resource: dict | None) -> str | None:
    """Field names of the resource, by their words, to find the field a derived query names."""
    type_ = resource.get("type") if resource else None
    fields = type_["fields"] if type_ else []
    wanted = camel(words(field))
    return next((candidate["name"] for candidate in fields if camel(words(candidate["name"])) == wanted), None)


def classify(
    operation: dict, resource: dict | None, framework_base: str | None = None, other_resources: list[str] | None = None
) -> dict:
    """Classifies one operation."""
    other_resources = other_resources or []
    result = result_shape(operation["returns"])
    named = _kind_from_name(operation, resource)
    if not named:
        return {
            "operation": operation,
            "kind": "custom",
            "confidence": "none",
            "reasons": [{"code": "noVerb"}],
            "result": result,
        }
    kind = named["kind"]
    key = resource.get("key") if resource else None
    resource_words = [singular(word) for word in words(resource["name"])] if resource else []
    # The resource's own key is not a parent: `findAllById(ids)` lists rows by their keys
    own_keys = {"id", *(key["fields"] if key else []), camel([*resource_words, "id"])}

    def is_parent(field: str) -> bool:
        if field in own_keys:
            return False
        field_words = words(field)
        joined = " ".join(field_words)
        return (bool(field_words) and field_words[-1] == "id") or any(
            joined.startswith(f"{other} ") for other in other_resources
        )

    # A list or a find whose result is many rows of a parent: `listByCategoryId`, `findByOrderId`
    if kind in ("find", "list") and named["by"] and result["shape"] in ("many", "page"):
        kind = "listByParent" if all(is_parent(field) for field in named["by"]) else "list"
    # `addTag(productId, tagId)`: the rest of the name is another resource
    link_kind = LINK_VERBS.get(named["verb"])
    rest_words = " ".join(singular(word) for word in operation_words(operation["name"])[1:])
    if link_kind and rest_words != "" and rest_words in other_resources and len(operation["parameters"]) >= 2:
        kind = link_kind
    reasons: list[dict] = [{"code": "verb", "verb": named["verb"]}]
    analysis = {"operation": operation, "kind": kind, "confidence": "probable", "reasons": reasons, "result": result}
    if named["by"]:
        analysis["by"] = [_resolve_field(field, resource) or field for field in named["by"]]

    if operation["origin"] == "inherited" and framework_base:
        analysis["confidence"] = "exact"
        analysis["reasons"] = [{"code": "framework", "base": framework_base}]
        return analysis
    if not _typed(operation):
        analysis["confidence"] = "review"
        reasons.append({"code": "noTypes"})
        return analysis
    if not _fits(kind, operation, result, resource):
        analysis["confidence"] = "conflict"
        reasons.append({"code": "signatureMismatch", "expected": SHAPES[kind]})
        return analysis
    reasons.append({"code": "signature"})
    # A derived query whose field the entity does not have may be misspelt or another table's
    if resource and resource.get("type"):
        for field in named["by"]:
            found = _resolve_field(field, resource)
            if found:
                reasons.append({"code": "field", "field": found})
            else:
                analysis["confidence"] = "review"
                reasons.append({"code": "missingField", "field": field})
    return analysis


def classify_component(component: dict, resource: dict | None, types: list[str] | None = None) -> list[dict]:
    """Classifies every operation of a component; `types` tells a parent or a linked resource apart."""
    signal = component["signal"]
    base = signal["base"] if signal["kind"] == "framework" else None
    own = " ".join(singular(word) for word in words(resource["name"])) if resource else ""
    others = list(dict.fromkeys(" ".join(singular(word) for word in words(name)) for name in (types or [])))
    others = [name for name in others if name not in (own, "")]
    analyses = [classify(operation, resource, base, others) for operation in component["operations"]]
    # Two declared ways to get a row by its key: neither is applied until the user chooses
    gets = [
        analysis
        for analysis in analyses
        if analysis["kind"] == "get"
        and analysis["operation"]["origin"] == "declared"
        and analysis["confidence"] != "conflict"
    ]
    if len(gets) > 1:
        for analysis in gets:
            analysis["confidence"] = "conflict"
            analysis["reasons"].append(
                {"code": "duplicate", "others": [other["operation"]["name"] for other in gets if other is not analysis]}
            )
    return analyses
