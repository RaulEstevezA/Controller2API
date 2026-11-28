"""Reading of annotations, decorators and attributes: written with `@` (Java, TypeScript, Python) or between
brackets (C#, PHP), shared by the code readers (web: core/code/annotations.ts)."""

from __future__ import annotations

from .lexer import Cursor


def read_at_annotation(cursor: Cursor, source: str) -> dict | None:
    """Reads `@Name`, `@pkg.Name` or `@Name(args)` at the cursor; None (the cursor unmoved) without a name."""
    if not cursor.is_("@") or not cursor.is_ident(1):
        return None
    cursor.next()
    name = cursor.next().value
    while cursor.is_(".") and cursor.is_ident(1):
        cursor.next()
        name += f".{cursor.next().value}"
    if not cursor.is_("("):
        return {"name": name}
    start = cursor.index
    cursor.skip_group()
    text = cursor.text_between(source, start, cursor.index)
    return {"name": name, "args": text[1:-1].strip()}


_TARGETS = {"property", "field", "param", "return", "method", "type"}


def read_bracket_attributes(cursor: Cursor, source: str) -> list[dict]:
    """Reads a bracketed attribute list: C# `[Required, MaxLength(40)]`, PHP `#[ORM\\Column(length: 40)]`."""
    start = cursor.index
    cursor.skip_group()
    end = cursor.index
    tokens = cursor.tokens
    annotations: list[dict] = []
    index = start + 1
    while index < end - 1:
        token = tokens[index]
        if token.kind != "ident":
            index += 1
            continue
        name = token.value
        index += 1
        while (
            index < end - 1
            and tokens[index].value in (".", "::", "\\")
            and index + 1 < len(tokens)
            and tokens[index + 1].kind == "ident"
        ):
            name += f"{tokens[index].value}{tokens[index + 1].value}"
            index += 2
        # C# attribute targets: [property: JsonPropertyName("x")]
        if index < len(tokens) and tokens[index].value == ":" and name in _TARGETS:
            index += 1
            continue
        annotation: dict = {"name": name}
        if index < len(tokens) and tokens[index].value == "(":
            depth = 0
            start_index = index
            while index < end:
                value = tokens[index].value
                if tokens[index].kind != "string":
                    if value in ("(", "[", "{"):
                        depth += 1
                    elif value in (")", "]", "}"):
                        depth -= 1
                        if depth == 0:
                            break
                index += 1
            annotation["args"] = source[tokens[start_index].end : tokens[index].start].strip()
            index += 1
        annotations.append(annotation)
        while index < end - 1 and tokens[index].value != ",":
            index += 1
        index += 1
    return annotations
