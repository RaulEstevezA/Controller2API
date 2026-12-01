"""Writing the lines of a generated file: nested lists are flattened and anything that is not a string is left out,
so a writer can say `condition and "line"`. Every file ends with one newline. Also the few things JavaScript writes
in its own way, so both versions write the same bytes (web: core/generate/text.ts)."""

from __future__ import annotations

import json
import math
from urllib.parse import quote


def lines(*items) -> list[str]:
    """The lines, flattened, without the ones left out (False, None, numbers)."""
    result: list[str] = []

    def add(item) -> None:
        if isinstance(item, (list, tuple)):
            for inner in item:
                add(inner)
        elif isinstance(item, str):
            result.append(item)

    for item in items:
        add(item)
    return result


def file_text(items) -> str:
    """A file's text: its lines joined, with one final newline."""
    return "\n".join(lines(*items)) + "\n"


def to_json(value, indent: int | None = None) -> str:
    """JSON as JavaScript's JSON.stringify writes it: compact, or indented with `indent` spaces."""
    if indent is None:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return json.dumps(value, ensure_ascii=False, indent=indent)


def quoted(text: str) -> str:
    """A string literal of C-like languages (Java, C#, TypeScript): `"{\\"a\\":1}"`."""
    return to_json(text)


def js_number(value) -> str:
    """A number as JavaScript's String() writes it: `20`, not `20.0`."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def js_string(value) -> str:
    """Any value as JavaScript's String() writes it."""
    if isinstance(value, str):
        return value
    if value is None:
        return "null"
    return js_number(value)


def encode_uri_component(text: str) -> str:
    """JavaScript's encodeURIComponent."""
    return quote(text, safe="-_.!~*'()")


def number_of(text: str) -> float | int | None:
    """JavaScript's Number() of a text, or None when it is not finite; integral values are ints."""
    stripped = text.strip()
    if stripped == "":
        return 0
    try:
        value = float(stripped)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    return int(value) if value.is_integer() else value


def sample_of(kind: str | None):
    """The sample of a value of each kind, to call an endpoint in the generated tests."""
    return {
        "integer": 1,
        "number": 1.5,
        "decimal": 1.5,
        "boolean": True,
        "date": "2026-01-31",
        "datetime": "2026-01-31T10:00:00Z",
        "uuid": "00000000-0000-0000-0000-000000000001",
        "array": [],
        "object": {},
    }.get(kind or "", "sample")
