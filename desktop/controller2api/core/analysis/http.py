"""The HTTP a controller already has (decision 15): routes declared on the controller and its methods with the
annotations, decorators or attributes of its framework. Laravel's routes live in route files, so a Laravel
controller shows no HTTP of its own here (web: core/analysis/http.ts)."""

from __future__ import annotations

import re


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


_STRING = re.compile(r"""(?:^|[(,=:\s])\s*(?:path\s*[=:]\s*|value\s*[=:]\s*|template\s*[=:]\s*)?["'`]([^"'`]*)["'`]""")


def _first_string(args: str | None) -> str | None:
    """The first string literal of an annotation's arguments: `"/products"`, `'{id}'`, `value = "/x"`."""
    if not args:
        return None
    match = _STRING.search(args)
    return match.group(1) if match else None


def normalize_path(path: str) -> str:
    """A path with its parameters in braces, whatever the framework writes: `:id` and `<int:id>` give `{id}`."""
    path = re.sub(r"<(?:\w+:)?([A-Za-z_]\w*)>", r"{\1}", path)
    path = re.sub(r"\{([A-Za-z_]\w*)(?::[^}]*)?\}", r"{\1}", path)
    return re.sub(r"(^|/):([A-Za-z_]\w*)", r"\1{\2}", path)


# Verbs named by an annotation (Spring, NestJS, ASP.NET Core) or by the decorator of a Python router
VERB_OF = {
    "GetMapping": "GET",
    "PostMapping": "POST",
    "PutMapping": "PUT",
    "PatchMapping": "PATCH",
    "DeleteMapping": "DELETE",
    "Get": "GET",
    "Post": "POST",
    "Put": "PUT",
    "Patch": "PATCH",
    "Delete": "DELETE",
    "HttpGet": "GET",
    "HttpPost": "POST",
    "HttpPut": "PUT",
    "HttpPatch": "PATCH",
    "HttpDelete": "DELETE",
    "get": "GET",
    "post": "POST",
    "put": "PUT",
    "patch": "PATCH",
    "delete": "DELETE",
}

# Annotations that give a path, and a verb through their arguments
ROUTE_ANNOTATIONS = {"RequestMapping", "Route", "Controller", "api_view"}


def _verb_in(args: str | None) -> str | None:
    match = re.search(r"\b(GET|POST|PUT|PATCH|DELETE)\b", args or "", re.IGNORECASE)
    return match.group(1).upper() if match else None


def _route_of(operation: dict, language: str) -> dict | None:
    for annotation in operation["annotations"]:
        name = _simple(annotation["name"])
        # Python's routers are written `@router.get(…)`: a lower-case verb counts only as the last part of a name
        lower = name == name.lower()
        verb = VERB_OF.get(name) if (not lower or (language == "python" and "." in annotation["name"])) else None
        if verb:
            return {"method": verb, "path": normalize_path(_first_string(annotation.get("args")) or ""), "from": name}
        if name in ROUTE_ANNOTATIONS:
            method = _verb_in(annotation.get("args"))
            if method:
                path = normalize_path(_first_string(annotation.get("args")) or "")
                return {"method": method, "path": path, "from": name}
    return None


# Methods of Django REST Framework's view sets, which are routes by their names
VIEW_SET_METHODS = {
    "list": {"method": "GET", "path": ""},
    "create": {"method": "POST", "path": ""},
    "retrieve": {"method": "GET", "path": "{pk}"},
    "update": {"method": "PUT", "path": "{pk}"},
    "partial_update": {"method": "PATCH", "path": "{pk}"},
    "destroy": {"method": "DELETE", "path": "{pk}"},
}

VIEW_SETS = {"ViewSet", "GenericViewSet", "ModelViewSet", "ReadOnlyModelViewSet"}


def _base_of(annotations: list[dict]) -> str | None:
    for annotation in annotations:
        if _simple(annotation["name"]) not in ROUTE_ANNOTATIONS:
            continue
        path = _first_string(annotation.get("args"))
        if path is not None:
            return normalize_path(path)
    return None


def http_of(component: dict, language: str) -> dict:
    """Reads the HTTP a controller declares: its base path and the route of each method that declares one."""
    routes = {}
    signal = component["signal"]
    view_set = signal["kind"] == "framework" and signal["base"] in VIEW_SETS
    for operation in component["operations"]:
        route = _route_of(operation, language)
        if route:
            routes[operation["name"]] = route
        elif view_set and operation["name"] in VIEW_SET_METHODS:
            routes[operation["name"]] = {**VIEW_SET_METHODS[operation["name"]], "from": signal["base"]}
    return {"base": _base_of(component["declaration"]["annotations"]), "routes": routes}


def has_http(http: dict) -> bool:
    """Whether a controller already has HTTP of its own."""
    return http["base"] is not None or len(http["routes"]) > 0
