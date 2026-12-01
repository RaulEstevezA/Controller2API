"""The rules a DTO declares on its fields, read from its annotations, the same in every language: lengths, ranges and
e-mail addresses. They are checked in the HTTP layer at the validation level "HTTP and the rules of the DTO"
(decision 23), answered as 422, and described in the OpenAPI contract (web: core/generate/rules.ts, where the
annotations read are listed)."""

from __future__ import annotations

import re

from .text import number_of


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _parts(args: str) -> list[str]:
    """The parts of an annotation's arguments at the top level: `min = 2, max = 40` → [`min = 2`, `max = 40`]."""
    result: list[str] = []
    depth = 0
    current = ""
    for char in args:
        if char in "([{":
            depth += 1
        if char in ")]}":
            depth -= 1
        if char == "," and depth == 0:
            result.append(current.strip())
            current = ""
        else:
            current += char
    if current.strip() != "":
        result.append(current.strip())
    return result


def _number(text: str | None):
    """A number written in an argument: `40`, `"1.5"`, `'3'`; None when it is not one."""
    if text is None:
        return None
    return number_of(re.sub(r"""^["']|["']$""", "", text.strip()))


_NAMED = re.compile(r"^([A-Za-z_]\w*)\s*[:=]\s*(.+)$", re.DOTALL)


def _argument(args: str | None, names: list[str], position: int | None):
    """The value of an argument by its name (`max = 40`, `max: 40`, `MinimumLength = 3`), else by its position."""
    if not args:
        return None
    items = _parts(re.sub(r"^\(|\)$", "", args))
    for item in items:
        match = _NAMED.match(item)
        if match and match.group(1) in names:
            return _number(match.group(2))
    if position is None:
        return None
    positional = [item for item in items if not re.match(r"^[A-Za-z_]\w*\s*[:=]", item)]
    return _number(positional[position]) if position < len(positional) else None


def _rules_of_annotation(annotation: dict) -> dict:
    name = _simple(annotation["name"])
    args = annotation.get("args")
    if name in ("Size", "Length"):
        return {"minLength": _argument(args, ["min"], 0), "maxLength": _argument(args, ["max"], 1)}
    if name in ("Min", "DecimalMin", "GreaterThanOrEqual"):
        return {"minimum": _argument(args, ["value"], 0)}
    if name in ("Max", "DecimalMax", "LessThanOrEqual"):
        return {"maximum": _argument(args, ["value"], 0)}
    if name in ("Email", "EmailAddress", "IsEmail"):
        return {"email": True}
    if name in ("NotBlank", "NotEmpty", "IsNotEmpty"):
        return {"minLength": 1}
    if name == "StringLength":
        return {
            "maxLength": _argument(args, ["maximumLength"], 0),
            "minLength": _argument(args, ["MinimumLength"], None),
        }
    if name == "MaxLength":
        return {"maxLength": _argument(args, ["length"], 0)}
    if name == "MinLength":
        return {"minLength": _argument(args, ["length"], 0)}
    if name == "Range":
        return {"minimum": _argument(args, ["min", "minimum"], 0), "maximum": _argument(args, ["max", "maximum"], 1)}
    return {}


def _rules_of_python_type(type_text: str) -> dict:
    rules: dict = {}
    if re.search(r"\bEmailStr\b", type_text):
        rules["email"] = True
    call = re.search(r"\b(?:Field|constr|conint|confloat|condecimal)\(([^)]*)\)", type_text)
    if not call:
        return rules
    return {
        **rules,
        "minLength": _argument(call.group(1), ["min_length"], None),
        "maxLength": _argument(call.group(1), ["max_length"], None),
        "minimum": _argument(call.group(1), ["ge"], None),
        "maximum": _argument(call.group(1), ["le"], None),
    }


def rules_of(field: dict) -> dict | None:
    """The rules of a field or a parameter, from its annotations and, in Python, its type; None without any. A key
    keeps the place it first took, as in the web version, since the writers list the rules in that order."""
    merged: dict = {}
    for annotation in field.get("annotations") or []:
        for key, value in _rules_of_annotation(annotation).items():
            merged[key] = value
    for key, value in _rules_of_python_type(field.get("typeText") or "").items():
        merged[key] = value
    rules = {key: value for key, value in merged.items() if value is not None}
    return rules or None


def string_sample(rules: dict | None) -> str:
    """A text that keeps the rules: an address when it must be one, else long enough and short enough."""
    if rules and rules.get("email"):
        return "someone@example.com"
    length = max(6, (rules or {}).get("minLength", 0))
    if rules and rules.get("maxLength") is not None:
        length = min(length, rules["maxLength"])
    return "sample".ljust(int(length), "x")[: int(length)]


def number_sample(rules: dict | None, fallback):
    """A number that keeps the rules."""
    value = fallback
    if rules and rules.get("minimum") is not None and value < rules["minimum"]:
        value = rules["minimum"]
    if rules and rules.get("maximum") is not None and value > rules["maximum"]:
        value = rules["maximum"]
    return value


def broken_sample(rules: dict | None, kind: str | None):
    """A value that breaks one of the rules, to test that it is answered as 422; None when nothing can break them."""
    if not rules:
        return None
    if kind in ("string", None):
        if rules.get("maxLength") is not None:
            return "x" * (int(rules["maxLength"]) + 1)
        if rules.get("minLength") is not None and rules["minLength"] > 0:
            return "x" * (int(rules["minLength"]) - 1)
        if rules.get("email"):
            return "not-an-address"
    if kind in ("integer", "number", "decimal"):
        if rules.get("maximum") is not None:
            return rules["maximum"] + 1
        if rules.get("minimum") is not None:
            return rules["minimum"] - 1
    return None
