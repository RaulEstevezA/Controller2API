"""What a type holds, the same in every language, as CRUD2Controller writes it in its contract (`kind`): to describe a
field in OpenAPI and to check it in the HTTP layer. Also the kind of a domain error by the name of its type
(web: core/generate/kinds.ts)."""

from __future__ import annotations

import re

from ..analysis.words import words

_KIND_NAMES: list[tuple[str, list[str]]] = [
    ("string", ["string", "str", "String", "char", "Character", "CharSequence", "text"]),
    (
        "integer",
        ["int", "Integer", "long", "Long", "short", "Short", "byte", "Byte", "BigInteger", "Int32", "Int64", "Int16"]
        + ["uint", "ulong", "bigint"],
    ),
    ("number", ["float", "Float", "double", "Double", "number", "Single"]),
    ("decimal", ["BigDecimal", "decimal", "Decimal"]),
    ("boolean", ["bool", "boolean", "Boolean"]),
    ("date", ["LocalDate", "date", "DateOnly"]),
    (
        "datetime",
        ["LocalDateTime", "Instant", "OffsetDateTime", "ZonedDateTime", "Date", "datetime", "DateTime"]
        + ["DateTimeOffset", "DateTimeImmutable", "DateTimeInterface", "Carbon", "CarbonImmutable"],
    ),
    ("uuid", ["UUID", "Guid", "uuid", "Uuid", "UuidInterface"]),
    (
        "array",
        ["[]", "List", "list", "ArrayList", "Set", "set", "HashSet", "Collection", "Iterable", "IEnumerable"]
        + ["ICollection", "IList", "IReadOnlyList", "Array", "ReadonlyArray", "Sequence", "tuple", "array"],
    ),
]

_KIND_OF_NAME = {name: kind for kind, names in _KIND_NAMES for name in names}

# Wrappers that only say a value may be missing: the kind is the one of what they hold. `Patch` is DB2CRUD's field of
# an update, which may be left out (decision 33)
_WRAPPERS = {"Optional", "Nullable", "Maybe", "Patch"}
_EMPTY = ("None", "null", "undefined")


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def is_wrapper(type_: dict | None) -> bool:
    """Whether a type only wraps a value that may be missing (`Optional<String>`, `Patch<String>`)."""
    return bool(type_) and _simple(type_["name"]) in _WRAPPERS


def field_kind(type_: dict | None, classes: set[str]) -> str | None:
    """The kind of a type as written, or None when it is not known (`object` for a type of the input)."""
    if not type_:
        return None
    name = _simple(type_["name"])
    args = type_.get("args") or []
    if name in _WRAPPERS and len(args) == 1:
        return field_kind(args[0], classes)
    # PHP writes `Patch` without what it holds (only its docblock says it): any value
    if name == "Patch" and not args:
        return None
    # `Annotated[str, Field(max_length=80)]` is a str with rules
    if name == "Annotated" and len(args) >= 1:
        return field_kind(args[0], classes)
    if name == "|":
        real = [arg for arg in args if arg["name"] not in _EMPTY]
        return field_kind(real[0], classes) if len(real) == 1 else None
    kind = _KIND_OF_NAME.get(name)
    if kind:
        return kind
    if name in classes:
        return "object"
    return None


def optional_field(field: dict) -> bool:
    """Whether a field may be left out or be null, as its declaration says."""
    if field.get("optional"):
        return True
    type_ = field.get("type")
    if type_ and type_.get("nullable"):
        return True
    name = _simple(type_["name"]) if type_ else ""
    if name == "|" and any(arg["name"] in _EMPTY for arg in type_.get("args") or []):
        return True
    return (
        name in _WRAPPERS or re.search(r"(\?$|\|\s*(None|null|undefined)\b|^Optional\[)", field["typeText"]) is not None
    )


# Words in the name of an error type that say its kind (`ProductNotFoundException`, `DuplicateEmailError`)
_ERROR_WORDS = [
    ("notFound", re.compile(r"not ?found|missing|no such")),
    ("conflict", re.compile(r"conflict|duplicate|already exists|exists")),
    ("validation", re.compile(r"validation|invalid|illegal argument")),
]


def error_kind_of(name: str) -> str | None:
    """The kind of a declared error type, by its name; None when the name does not say it."""
    said = " ".join(words(_simple(name)))
    return next((kind for kind, pattern in _ERROR_WORDS if pattern.search(said)), None)
