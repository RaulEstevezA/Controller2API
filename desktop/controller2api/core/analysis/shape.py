"""The shape of what an operation returns, the same way in the five languages: one value, maybe one, many, a
page of them, or nothing. Promises and tasks are awaited first (web: core/analysis/shape.ts)."""

import re


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


# Wrappers a caller awaits; their last argument is the value
AWAITED = {"Promise", "Task", "ValueTask", "Awaitable", "Coroutine", "CompletableFuture", "Future", "Mono"}

# Wrappers of a value that may be missing
OPTIONAL = {"Optional", "Maybe", "Option"}

MANY = {
    "[]", "List", "ArrayList", "Collection", "Set", "Iterable", "Stream", "Flux", "IEnumerable", "IAsyncEnumerable",
    "IList", "IReadOnlyList", "ICollection", "IReadOnlyCollection", "ISet", "Array", "ReadonlyArray", "list", "set",
    "frozenset", "Sequence", "Iterator", "Generator", "AsyncIterator", "QuerySet", "array", "iterable",
}  # fmt: skip

PAGES = {
    "Page", "Slice", "CursorPage", "Paginator", "LengthAwarePaginator", "CursorPaginator", "PagedResult",
    "PagedList", "PaginatedList", "IPagedList", "Paginated",
}  # fmt: skip

NOTHING = {"void", "None", "never", "null", "undefined", "Unit", "NoReturn"}


def _is_nothing(type_: dict) -> bool:
    return type_["name"] in NOTHING


def _optional(result: dict) -> dict:
    """A single value that may be missing; a missing list is still a list."""
    return {"shape": "optional", "item": result["item"]} if result["shape"] == "one" else result


def result_shape(type_: dict | None, awaited: bool = False) -> dict:
    """The shape of a return type and the type of each value in it; `one` with no item when it is not known."""
    if not type_:
        return {"shape": "one", "item": None}
    name = _simple(type_["name"])
    args = type_["args"]
    # A bare `Task` is C#'s awaited nothing; inside a promise it can only be a type of the CRUD
    if name in AWAITED and not (awaited and len(args) == 0):
        return {"shape": "none", "item": None} if len(args) == 0 else result_shape(args[-1], True)
    if _is_nothing(type_):
        return {"shape": "none", "item": None}
    if type_["name"] == "|":
        values = [option for option in args if not _is_nothing(option)]
        if len(values) == 1 and len(values) < len(args):
            return _optional(result_shape(values[0], awaited))
        return {"shape": "one", "item": type_}
    if name in OPTIONAL:
        return _optional(result_shape(args[0] if args else None, awaited))
    if name in PAGES:
        return {"shape": "page", "item": args[0] if args else None}
    if name in MANY:
        return {"shape": "many", "item": args[-1] if args else None}
    if type_.get("nullable"):
        return {"shape": "optional", "item": {**type_, "nullable": False}}
    return {"shape": "one", "item": type_}
