"""Checks of a design before any code is written. An endpoint with an error is left out of the HTTP layer and the
reason is shown; a warning is shown and the endpoint is kept. The security warnings say what Controller2API cannot
decide from the code (decision 29) (web: core/design/validate.ts)."""

from __future__ import annotations

import re

VALID_PATH = re.compile(r"^/[A-Za-z0-9\-._~{}/]*$")

# The verbs each kind usually takes
USUAL = {
    "get": ["GET"],
    "list": ["GET"],
    "find": ["GET"],
    "listByParent": ["GET"],
    "create": ["POST", "PUT"],
    "update": ["PUT", "PATCH", "POST"],
    "delete": ["DELETE", "POST"],
}


def path_parameters(path: str) -> list[str]:
    """The parameters a path names: `/products/{id}/lines/{lineId}` gives `id` and `lineId`."""
    return re.findall(r"\{([^}]+)\}", path)


def _route_shape(path: str) -> str:
    """A path with its parameters unnamed, so `/products/{id}` and `/products/{productId}` are the same route."""
    return re.sub(r"/+$", "", re.sub(r"\{[^}]+\}", "{}", path)).lower()


def _endpoint_problems(resource: dict, endpoint: dict) -> list[dict]:
    problems = []
    at = {"controller": resource["controller"], "endpoint": endpoint["id"]}
    if not VALID_PATH.match(endpoint["path"]):
        problems.append({"severity": "error", "code": "invalidPath", **at, "params": {"path": endpoint["path"]}})
    named = path_parameters(endpoint["path"])
    in_path = [parameter["name"] for parameter in endpoint["parameters"] if parameter["in"] == "path"]
    for name in named:
        if name not in in_path:
            problems.append({"severity": "error", "code": "unknownPathParameter", **at, "params": {"name": name}})
    for name in in_path:
        if name not in named:
            problems.append({"severity": "error", "code": "missingPathParameter", **at, "params": {"name": name}})
    if endpoint["method"] in ("GET", "DELETE") and any(
        parameter["in"] == "body" for parameter in endpoint["parameters"]
    ):
        problems.append(
            {"severity": "warning", "code": "bodyWithoutPayload", **at, "params": {"method": endpoint["method"]}}
        )
    usual = USUAL.get(endpoint["kind"])
    if endpoint["declared"] and usual and endpoint["method"] not in usual:
        params = {"method": endpoint["method"], "kind": endpoint["kind"]}
        problems.append({"severity": "warning", "code": "unusualVerb", **at, "params": params})
    if endpoint["exposed"] and endpoint["method"] != "GET" and endpoint["access"] == "public":
        problems.append({"severity": "warning", "code": "publicWrite", **at})
    return problems


def check_design(design: dict) -> list[dict]:
    """Every problem of a design, errors first, in the order of the resources and endpoints."""
    problems: list[dict] = []
    routes: dict[str, dict] = {}
    for resource in design["resources"]:
        for endpoint in resource["endpoints"]:
            if not endpoint["included"]:
                continue
            problems.extend(_endpoint_problems(resource, endpoint))
            if not endpoint["exposed"]:
                continue
            route = f"{endpoint['method']} {_route_shape(endpoint['path'])}"
            other = routes.get(route)
            if other:
                problems.append(
                    {
                        "severity": "error",
                        "code": "duplicateRoute",
                        "controller": resource["controller"],
                        "endpoint": endpoint["id"],
                        "params": {"route": f"{endpoint['method']} {endpoint['path']}", "other": other["id"]},
                    }
                )
            else:
                routes[route] = endpoint
        exposed = [endpoint for endpoint in resource["endpoints"] if endpoint["exposed"]]
        if resource["access"]["confirmed"] and not exposed and resource["endpoints"]:
            problems.append({"severity": "warning", "code": "nothingExposed", "controller": resource["controller"]})
        # Whose object it is cannot be read from the code: every exposed endpoint with a key gets the warning once
        if any(parameter["in"] == "path" for endpoint in exposed for parameter in endpoint["parameters"]):
            problems.append({"severity": "warning", "code": "ownership", "controller": resource["controller"]})
    errors = [problem for problem in problems if problem["severity"] == "error"]
    return errors + [problem for problem in problems if problem["severity"] == "warning"]


def blocked_endpoints(problems: list[dict]) -> set[str]:
    """The endpoints an error leaves out of the HTTP layer."""
    return {problem["endpoint"] for problem in problems if problem["severity"] == "error" and problem.get("endpoint")}
