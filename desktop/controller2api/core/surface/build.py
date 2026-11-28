"""Builds the controller surface from the declarations a code reader found: which types are controllers, and
which operations each one offers (taken from CRUD2Controller, which finds services and repositories the same way).
The rules are the same for every language; what changes is the vocabulary, read from vocabularies.json, the same
file the web version writes (web: core/surface/build.ts)."""

from __future__ import annotations

import json
import re
from pathlib import Path

from ..code.lexer import C_LIKE, Cursor, tokenize
from ..code.type_syntax import TypeSyntax, read_type

# What each language says about controllers, as the web version wrote it (shared/vocabularies.json)
VOCABULARIES: dict = json.loads((Path(__file__).parent / "vocabularies.json").read_text(encoding="utf-8"))

# Name endings that give a role when nothing else does, in the order they are tried
ROLE_SUFFIXES = (("Controller", "controller"),)

# Types a caller awaits: TypeScript's promises, Python's awaitables, C#'s tasks
AWAITED = {"Promise", "Awaitable", "Coroutine", "Task", "ValueTask"}

_VOCABULARY_SYNTAX = TypeSyntax("<>", array_suffix=True, unions=True, nullable_suffix=True)


def simple_name(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _parse_type(text: str) -> dict:
    """Reads a type written in a vocabulary (`Optional<T>`), with the generic syntax every vocabulary uses."""
    return read_type(Cursor(tokenize(text, C_LIKE)), _VOCABULARY_SYNTAX) or {"name": text, "args": []}


def _substitute(type_: dict, bindings: dict) -> dict:
    """Replaces generic parameters by the arguments a component gives them (`T` → `Product`)."""
    bound = bindings.get(type_["name"])
    if bound is not None and not type_["args"]:
        return {**bound, "nullable": True} if type_.get("nullable") else bound
    return {**type_, "args": [_substitute(arg, bindings) for arg in type_["args"]]}


def _type_text(type_: dict, generics: str) -> str:
    """Writes a type back as text, for display, with the generic brackets of the language."""
    if type_["name"] == "[]":
        return f"{_type_text(type_['args'][0], generics)}[]"
    if type_["name"] == "|":
        return " | ".join(_type_text(arg, generics) for arg in type_["args"])
    args = ", ".join(_type_text(arg, generics) for arg in type_["args"])
    name = type_["name"] if not type_["args"] else f"{type_['name']}{generics[0]}{args}{generics[1]}"
    return f"{name}?" if type_.get("nullable") else name


def _inherited_operations(framework: dict, args: list, index: dict, owner: dict, generics: str) -> list[dict]:
    bindings = {
        name: args[position] if position < len(args) else {"name": name, "args": []}
        for position, name in enumerate(framework["typeParameters"])
    }
    own = []
    for operation in framework["operations"]:
        returns = _substitute(_parse_type(operation["returns"]), bindings)
        parameters = []
        for parameter in operation["parameters"]:
            type_ = _substitute(_parse_type(parameter["type"]), bindings)
            parameters.append(
                {
                    "name": parameter["name"],
                    "type": type_,
                    "typeText": _type_text(type_, generics),
                    "annotations": [],
                    "variadic": False,
                }
            )
        own.append(
            {
                "name": operation["name"],
                "parameters": parameters,
                "returns": returns,
                "returnsText": _type_text(returns, generics),
                "async": returns["name"] in AWAITED,
                "throws": [],
                "annotations": [],
                "origin": "inherited",
                "source": owner["source"],
            }
        )
    parents = []
    for name in framework["extends"]:
        parent = index.get(name)
        if parent:
            parents.extend(_inherited_operations(parent, args, index, owner, generics))
    return own + parents


def _role_of(type_: dict, vocabulary: dict, index: dict) -> dict | None:
    if type_["kind"] in ("record", "enum"):
        return None
    for supertype in type_["supertypes"]:
        framework = index.get(simple_name(supertype["name"]))
        if framework:
            return {
                "role": framework["role"],
                "signal": {"kind": "framework", "base": framework["name"]},
                "base": supertype,
            }
    for annotation in type_["annotations"]:
        role = vocabulary["roleAnnotations"].get(simple_name(annotation["name"]))
        if role:
            return {"role": role, "signal": {"kind": "annotation", "annotation": simple_name(annotation["name"])}}
    for suffix, role in ROLE_SUFFIXES:
        if type_["name"].endswith(suffix) and type_["name"] != suffix:
            return {"role": role, "signal": {"kind": "name", "suffix": suffix}}
    return None


def _is_operation(method: dict) -> bool:
    return not method["constructor"] and not method["static"] and not method["private"]


def _declared_operation(method: dict) -> dict:
    return {
        "name": method["name"],
        "parameters": method["parameters"],
        "returns": method["returns"],
        "returnsText": method["returnsText"],
        "async": method["async"],
        "throws": method["throws"],
        "annotations": method["annotations"],
        "origin": "declared",
        "source": method["source"],
    }


def _parameter_types(operation: dict) -> str:
    return ",".join(
        simple_name(parameter["type"]["name"] if parameter["type"] else parameter["typeText"])
        for parameter in operation["parameters"]
    )


def _same_call(a: dict, b: dict) -> bool:
    return a["name"] == b["name"] and _parameter_types(a) == _parameter_types(b)


def _unique(inherited: list[dict], declared: list[dict]) -> list[dict]:
    kept: list[dict] = []
    for operation in inherited:
        if not any(_same_call(own, operation) for own in declared) and not any(
            _same_call(other, operation) for other in kept
        ):
            kept.append(operation)
    return kept


def build_surface(files: list[dict], vocabulary: dict) -> dict:
    """Builds the surface of a set of files of one language; implementations of a component interface are left
    out, as callers depend on the interface."""
    index = {item["name"]: item for item in vocabulary["frameworkInterfaces"]}
    found = [
        {"type": type_, "module": file["module"], "role": _role_of(type_, vocabulary, index)}
        for file in files
        for type_ in file["types"]
    ]
    locations: dict = {}
    for file in files:
        for type_ in file["types"]:
            if not type_.get("outer"):
                locations[type_["name"]] = (
                    {"module": file["module"], "file": file["name"]} if file.get("name") else {"module": file["module"]}
                )
    interfaces = {item["type"]["name"] for item in found if item["role"] and item["type"]["kind"] == "interface"}
    interface_methods = {
        item["type"]["name"]: [method["name"] for method in item["type"]["methods"]]
        for item in found
        if item["role"] and item["type"]["kind"] == "interface"
    }

    def implements_by_name(type_: dict) -> bool:
        own = {method["name"] for method in type_["methods"]}
        return any(
            type_["name"] != name and type_["name"].endswith(name) and all(method in own for method in methods)
            for name, methods in interface_methods.items()
        )

    implementations = [
        item["type"]
        for item in found
        if item["type"]["kind"] == "class"
        and (
            any(simple_name(supertype["name"]) in interfaces for supertype in item["type"]["supertypes"])
            or implements_by_name(item["type"])
        )
    ]

    components = []
    types = []
    for item in found:
        type_, module, role = item["type"], item["module"], item["role"]
        if any(type_ is implementation for implementation in implementations):
            continue
        if not role:
            types.append(type_)
            continue
        declared = [_declared_operation(method) for method in type_["methods"] if _is_operation(method)]
        framework = index.get(simple_name(role["base"]["name"])) if role.get("base") else None
        inherited = (
            _unique(
                _inherited_operations(framework, role["base"]["args"], index, type_, vocabulary["generics"]), declared
            )
            if framework
            else []
        )
        component = {
            "name": type_["name"],
            "module": module,
            "role": role["role"],
            "signal": role["signal"],
            "declaration": type_,
            "operations": declared + inherited,
        }
        if role.get("base"):
            component["base"] = role["base"]
        components.append(component)
    imports = list(dict.fromkeys(item for file in files for item in file["imports"]))
    imported: dict = {}
    for file in files:
        for name, module in (file.get("importedNames") or {}).items():
            if name not in imported:
                imported[name] = {"module": module, "file": file["name"]} if file.get("name") else {"module": module}
    return {
        "origin": "code",
        "language": vocabulary["language"],
        "components": components,
        "types": types,
        "locations": locations,
        "imports": imports,
        "imported": imported,
    }
