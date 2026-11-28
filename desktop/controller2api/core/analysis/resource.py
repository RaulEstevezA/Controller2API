"""The resource of a component: the entity it manages (`ProductController` → `Product`) and that entity's key.
Signals are tried in order: the generic argument of the framework interface, then the types the operations
return, then the component's name (web: core/analysis/resource.ts)."""

from __future__ import annotations

import re

from .shape import result_shape
from .words import camel, singular, words

# Last words of a component name that say its role, not its resource
ROLE_WORDS = {
    "controller",
    "controllers",
    "api",
    "endpoint",
    "endpoints",
    "resource",
    "view",
    "viewset",
    "set",
    "handler",
    "impl",
    "interface",
}

# Last words of a type name that say its use, not its resource (DB2CRUD's naming rules, decision 7)
USE_WORDS = {
    "entity",
    "model",
    "dto",
    "record",
    "request",
    "input",
    "command",
    "response",
    "output",
    "read",
    "create",
    "update",
    "view",
    "data",
}

# Annotations that mark the key of an entity, by simple name
KEY_ANNOTATIONS = {
    "Id",
    "Key",
    "PrimaryKey",
    "PrimaryGeneratedColumn",
    "PrimaryColumn",
    "ObjectIdColumn",
    "BsonId",
    "EmbeddedId",
}


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _stem(name: str, endings: set[str]) -> str:
    """The resource words of a name: `ProductRepository` and `ProductRead` both give `product`."""
    items = words(_simple(name))
    while len(items) > 1 and items[-1] in endings:
        items.pop()
    return " ".join(singular(word) for word in items)


def resource_stem(name: str) -> str:
    """The resource a type name is about, without the words of its use."""
    return _stem(name, USE_WORDS)


def _find_type(name: str, types: list[dict]) -> dict | None:
    """The type of a list read under its name, preferring the entity to its DTOs."""
    exact = next((type_ for type_ in types if type_["name"] == _simple(name)), None)
    if exact:
        return exact
    wanted = _stem(name, USE_WORDS)
    return next(
        (type_ for type_ in types if type_["kind"] != "enum" and _stem(type_["name"], USE_WORDS) == wanted), None
    )


def _key_of(entity: dict | None, resource_name: str, framework_key: dict | None) -> dict | None:
    """The key of an entity: an annotated field, else a field named like a key."""
    annotated = [
        field
        for field in (entity["fields"] if entity else [])
        if any(_simple(annotation["name"]) in KEY_ANNOTATIONS for annotation in field["annotations"])
    ]
    if annotated:
        return {
            "fields": [field["name"] for field in annotated],
            "type": annotated[0]["type"] if len(annotated) == 1 else None,
            "confidence": "exact",
            "reason": "annotation",
        }
    resource_words = [singular(word) for word in words(resource_name)]
    named = next(
        (
            field
            for field in (entity["fields"] if entity else [])
            if camel(words(field["name"])) == "id" or camel(words(field["name"])) == camel([*resource_words, "id"])
        ),
        None,
    )
    if framework_key:
        return {
            "fields": [named["name"]] if named else [],
            "type": framework_key,
            "confidence": "exact",
            "reason": "framework",
        }
    if named:
        return {"fields": [named["name"]], "type": named["type"], "confidence": "probable", "reason": "name"}
    return None


def _capitalized(stem: str) -> str:
    return "".join(word[0].upper() + word[1:] for word in stem.split(" "))


def resource_of(component: dict, types: list[dict]) -> dict | None:
    """Finds the resource of a component and its key; None when nothing points to one."""
    own = _stem(component["name"], ROLE_WORDS)
    base = component.get("base")
    if base and base["args"]:
        name = _simple(base["args"][0]["name"])
        type_ = _find_type(name, types)
        key = base["args"][1] if len(base["args"]) > 1 else None
        return {
            "name": name,
            "type": type_,
            "confidence": "exact",
            "reason": "framework",
            "key": _key_of(type_, name, key),
        }
    # A returned type of the same resource as the component's name: `ProductController.get(): ProductRead`
    for operation in component["operations"]:
        item = result_shape(operation["returns"])["item"]
        if not item or item["name"] == "|":
            continue
        type_ = _find_type(item["name"], types)
        if type_ and _stem(type_["name"], USE_WORDS) == own:
            name = _capitalized(own)
            # The entity, when the input declares it; a controller's input often has only its DTOs, which give the
            # fields and the key but not the resource's name
            entity = next((candidate for candidate in types if candidate["name"] == name), None) or type_
            return {
                "name": name,
                "type": entity,
                "confidence": "probable",
                "reason": "returns",
                "key": _key_of(entity, name, None),
            }
    if own == "" or own == _stem(component["name"], set()):
        return None
    type_ = _find_type(own, types)
    name = type_["name"] if type_ else _capitalized(own)
    return {
        "name": name,
        "type": type_,
        "confidence": "probable" if type_ else "review",
        "reason": "name",
        "key": _key_of(type_, name, None),
    }
