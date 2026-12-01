"""Reads type expressions written in code (`List<Order>`, `Optional[str]`, `string | null`) into a
language-neutral type, `{"name", "args", "nullable"?}`; each reader supplies its own syntax
(web: core/code/typeSyntax.ts)."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass

from .lexer import Cursor


@dataclass(frozen=True)
class TypeSyntax:
    """How a language writes types. Every option is off by default."""

    generics: str  # "<>" or "[]"
    array_suffix: bool = False
    nullable_suffix: bool = False
    nullable_prefix: bool = False
    unions: bool = False
    pointers: bool = False
    bracket_collections: bool = False
    go_collections: bool = False
    references: bool = False
    separators: tuple[str, ...] = (".",)
    custom: Callable[[Cursor], dict | None] | None = None
    intersections: bool = False


def _type(name: str, args: list | None = None) -> dict:
    return {"name": name, "args": args or []}


def _read_name(cursor: Cursor, syntax: TypeSyntax) -> str | None:
    separators = syntax.separators
    name = ""
    # A leading separator: `\DateTime` in PHP
    for separator in separators:
        if cursor.is_(separator) and separator != ".":
            cursor.next()
            name = separator
    if not cursor.is_ident():
        return None if name == "" else name
    name += cursor.next().value
    while True:
        separator = next((item for item in separators if cursor.is_(item)), None)
        if separator and cursor.is_ident(1):
            cursor.next()
            name += separator + cursor.next().value
            continue
        return name


def _read_arguments(cursor: Cursor, syntax: TypeSyntax, close: str) -> list[dict]:
    args: list[dict] = []
    while not cursor.done and not cursor.is_(close):
        arg = read_type(cursor, syntax)
        if arg:
            args.append(arg)
        # What is not a type (`Field(max_length=80)` in `Annotated[str, ...]`, a literal) is skipped, brackets and all
        depth = 0
        while not cursor.done and (depth > 0 or (not cursor.is_(close) and not cursor.is_(","))):
            if cursor.is_("(") or cursor.is_("[") or cursor.is_("{"):
                depth += 1
            elif cursor.is_(")") or cursor.is_("]") or cursor.is_("}"):
                depth -= 1
            cursor.next()
        if not cursor.eat(","):
            break
    cursor.eat(close)
    return args


def _read_single(cursor: Cursor, syntax: TypeSyntax) -> dict | None:
    if syntax.references:
        while (
            cursor.is_("&")
            or cursor.is_("mut")
            or cursor.is_("dyn")
            or cursor.is_("impl")
            or (cursor.is_("'") and cursor.is_ident(1))
        ):
            if cursor.is_("'"):
                cursor.next()
            cursor.next()

    nullable = False
    if syntax.nullable_prefix and cursor.eat("?"):
        nullable = True
    if syntax.pointers:
        while cursor.eat("*"):
            nullable = True

    type_: dict | None = None
    custom = None
    if syntax.go_collections and cursor.is_("["):
        cursor.next()
        while not cursor.done and not cursor.is_("]"):
            cursor.next()
        cursor.eat("]")
        items = _read_single(cursor, syntax)
        type_ = _type("[]", [items] if items else [])
    elif syntax.go_collections and cursor.is_("map") and cursor.is_("[", 1):
        cursor.next()
        cursor.next()
        key = read_type(cursor, syntax)
        cursor.eat("]")
        value = _read_single(cursor, syntax)
        type_ = _type("{}", [key or _type("string"), value or _type("any")])
    elif syntax.bracket_collections and cursor.is_("["):
        cursor.next()
        first = read_type(cursor, syntax)
        if cursor.eat(":"):
            value = read_type(cursor, syntax)
            cursor.eat("]")
            type_ = _type("{}", [first or _type("Any"), value or _type("Any")])
        else:
            cursor.eat("]")
            type_ = _type("[]", [first] if first else [])
    elif syntax.custom and (custom := syntax.custom(cursor)):
        type_ = custom
    elif cursor.is_("("):
        # A parenthesized type; tuples and function types are of unknown shape
        start = cursor.index
        cursor.next()
        inner = read_type(cursor, syntax)
        if inner and cursor.eat(")") and not cursor.is_("=>") and not cursor.is_("->"):
            type_ = inner
        else:
            cursor.index = start
            cursor.skip_group()
            if cursor.eat("=>") or cursor.eat("->"):
                read_type(cursor, syntax)
            type_ = _type("any")
    elif cursor.peek() is not None and cursor.peek().kind in ("string", "number"):
        # Literal types (`'active' | 'inactive'`)
        token = cursor.next()
        type_ = _type(json.dumps(token.value, ensure_ascii=False) if token.kind == "string" else token.value)
    else:
        name = _read_name(cursor, syntax)
        if name is None:
            return None
        open_, close = ("<", ">") if syntax.generics == "<>" else ("[", "]")
        args: list[dict] = []
        if cursor.is_(open_) and not (syntax.array_suffix and open_ == "[" and cursor.is_("]", 1)):
            cursor.next()
            args = _read_arguments(cursor, syntax, close)
        type_ = _type(name, args)

    while True:
        if syntax.array_suffix and cursor.is_("[") and cursor.is_("]", 1):
            cursor.next()
            cursor.next()
            type_ = _type("[]", [type_])
            continue
        if syntax.nullable_suffix and (cursor.is_("?") or cursor.is_("!")):
            cursor.next()
            type_ = {**type_, "nullable": True}
            continue
        break
    if nullable:
        type_ = {**type_, "nullable": True}
    return type_


def read_type(cursor: Cursor, syntax: TypeSyntax) -> dict | None:
    """Reads a type at the cursor, or returns None (and moves nothing) when there is none."""
    if syntax.unions and (cursor.is_("|") or (syntax.intersections and cursor.is_("&"))):
        cursor.next()
    first = _read_intersection(cursor, syntax)
    if not first or not syntax.unions or not cursor.is_("|"):
        return first
    options = [first]
    while cursor.eat("|"):
        option = _read_intersection(cursor, syntax)
        if option:
            options.append(option)
    return _type("|", options)


def _read_intersection(cursor: Cursor, syntax: TypeSyntax) -> dict | None:
    first = _read_single(cursor, syntax)
    if not first or not syntax.intersections or not cursor.is_("&"):
        return first
    parts = [first]
    while cursor.eat("&"):
        part = _read_single(cursor, syntax)
        if part:
            parts.append(part)
    return _type("&", parts)
