"""What the TypeScript writers (Express, NestJS) share: where the layer goes, how it imports the names of the input
from their files, the TypeScript literal of a sample, and how a value of the request is read in its kind
(web: core/generate/typescriptCommon.ts)."""

from __future__ import annotations

import re

from .text import js_number, sample_of

# The file a name of the input is imported from when neither the code nor the contract says it
TS_INPUT_FILE = "src/controllers.ts"

_SOURCE_FILE = re.compile(r"\.(ts|mts|cts|js)$")
# A name JavaScript can write without quotes
IDENTIFIER = re.compile(r"^[A-Za-z_$][\w$]*$", re.ASCII)


def _said_file(plan: dict, name: str) -> str:
    return ((plan["locations"].get(name) or {}).get("file") or "") or plan["modules"].get(name) or ""


def file_of(plan: dict, name: str) -> str:
    """The file of a name: the code's or the contract's (`src/tasks/task.controller.ts`), else the input's file."""
    module = _said_file(plan, name)
    if not module:
        return TS_INPUT_FILE
    return module if _SOURCE_FILE.search(module) else f"{module}.ts"


def guessed_file(plan: dict, name: str) -> bool:
    """Whether neither the code nor the contract says where a name lives."""
    return not _said_file(plan, name)


def layer_folder(plan: dict) -> str:
    """The folder of the layer: `http/` next to the controllers' folder (`src/tasks/` → `src/http/`), else `src/http`."""
    folders = [file_of(plan, resource["controller"]).split("/")[:-1] for resource in plan["resources"]]
    common: list[str] = []
    for index in range(min(len(folder) for folder in folders)):
        part = folders[0][index]
        if all(folder[index] == part for folder in folders):
            common.append(part)
        else:
            break
    if len(common) > 1:
        common.pop()
    return "/".join([*(common or ["src"]), "http"])


def relative_import(from_: str, to: str) -> str:
    """The import specifier of a file from another, without its extension: `../controllers`."""
    source = from_.split("/")[:-1]
    target = _SOURCE_FILE.sub("", to).split("/")
    shared = 0
    while shared < len(source) and shared < len(target) - 1 and source[shared] == target[shared]:
        shared += 1
    up = len(source) - shared
    path = "/".join([*([".."] * up), *target[shared:]])
    return f"./{path}" if up == 0 else path


def input_imports(plan: dict, from_: str, names, type_only=frozenset()) -> list[str]:
    """`import { A, B } from '…'` lines for names of the input, by file, with a TODO for the guessed ones."""
    by_file: dict[str, list[str]] = {}
    unsure: list[str] = []
    for name in dict.fromkeys(names):
        found = by_file.setdefault(file_of(plan, name), [])
        if name not in found:
            found.append(name)
        if guessed_file(plan, name):
            unsure.append(name)
    result: list[str] = []
    if unsure:
        result.append(
            f"// TODO: the input does not say where {', '.join(unsure)} {'lives' if len(unsure) == 1 else 'live'}: imported from {TS_INPUT_FILE}; change it if not."
        )
    for file, found in sorted(by_file.items()):
        specifiers = [f"type {name}" if name in type_only else name for name in sorted(found)]
        result.append(f"import {{ {', '.join(specifiers)} }} from '{relative_import(from_, file)}'")
    return result


def ts_value(value) -> str:
    """A TypeScript literal of a JSON value."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(ts_value(item) for item in value) + "]"
    if isinstance(value, dict):
        if not value:
            return "{}"
        entries = ", ".join(
            f"{key if IDENTIFIER.match(key) else ts_value(key)}: {ts_value(item)}" for key, item in value.items()
        )
        return f"{{ {entries} }}"
    return js_number(value)


def fake_answer(endpoint: dict, plan: dict) -> str:
    """What a fake controller returns for an endpoint: a sample of its answer."""
    response = endpoint["response"]
    if not response:
        return "undefined"
    if response.get("many"):
        return "[]"
    type_ = next((item for item in plan["types"] if item["name"] == response.get("type")), None)
    if type_:
        return ts_value({field["name"]: sample_of(field["kind"]) for field in type_["fields"]})
    kind = response.get("kind")
    return ts_value(sample_of(kind)) if kind and kind != "object" else "{}"


def argument_type(resource: dict, endpoint: dict, index: int) -> str:
    """The type of argument `index` of a controller's method, without importing it: `Parameters<C['m']>[0]`."""
    return f"Parameters<{resource['controller']}['{endpoint['operation']}']>[{index}]"


def colon_path(path: str) -> str:
    """The routes' path syntax: `{id}` → `:id`."""
    return re.sub(r"\{([^}]+)\}", r":\1", path)


def reads_as_number(value: dict) -> bool:
    """Whether a value of the path or the query is read as a number, by its kind."""
    return value["kind"] in ("integer", "number", "decimal")


# The versions the generated TypeScript projects use
TS_VERSIONS = {
    "typescript": "^6.0.3",
    "node": "^24.10.0",
    "vitest": "^4.1.0",
    "supertest": "^7.1.0",
    "typesSupertest": "^6.0.3",
    "jose": "^6.1.0",
    "tsx": "^4.20.0",
}
