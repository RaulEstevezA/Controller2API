"""Registry of the framework writers (Registry pattern): each one spells the same plan in its framework. A new
framework is a new writer added here; nothing else changes. Every project also gets its OpenAPI contract and notes
that say what was written, what the user still has to do and what security is left to them (decision 29)
(web: core/generate/registry.ts)."""

from __future__ import annotations

import importlib
import re

from ..openapi.build import build_open_api, open_api_text
from .plan import plan_http
from .text import file_text, lines

# Each writer: its framework's name as its notes say it, and the module and functions that write it. A module is
# loaded the first time its framework is written.
WRITERS = {
    "springBoot": ("Spring Boot", "spring_boot", "write_spring_boot", "spring_needs"),
    "fastapi": ("FastAPI", "fastapi", "write_fastapi", "fastapi_needs"),
    "djangoRest": ("Django REST framework", "django_rest", "write_django_rest", "django_rest_needs"),
    "express": ("Express", "express", "write_express", "express_needs"),
    "nestjs": ("NestJS", "nestjs", "write_nest", "nest_needs"),
    "aspnetCore": ("ASP.NET Core", "aspnet_core", "write_aspnet", "aspnet_needs"),
    "laravel": ("Laravel", "laravel", "write_laravel", "laravel_needs"),
    "symfony": ("Symfony", "symfony", "write_symfony", "symfony_needs"),
}


def is_written(framework: str) -> bool:
    """Whether the framework has a writer yet."""
    return framework in WRITERS


def _writer(framework: str) -> dict:
    name, module, write, needs = WRITERS[framework]
    loaded = importlib.import_module(f"{__package__}.{module}")
    return {"name": name, "write": getattr(loaded, write), "needs": getattr(loaded, needs)}


def _access_text(endpoint: dict) -> str:
    if endpoint["access"] == "public":
        return "anyone"
    if endpoint["access"] == "roles":
        return "roles " + ", ".join(endpoint["roles"])
    return "authenticated"


# The files of the minimal application a project usually has already, with its own contents: a manifest of
# dependencies, the settings of a tool. Replacing them would lose what they hold (decision 30)
_OWN_FILES = re.compile(
    r"^(requirements.*\.txt|package\.json|tsconfig.*\.json|pom\.xml|.*\.csproj|composer\.json|phpunit\.xml|global\.json|pytest\.ini|\.gitignore|\.env\.example)$"
)


def files_to_merge(files: list[dict]) -> list[str]:
    """The files written that the user's project may already have, to be merged into theirs, not replaced."""
    return [file["path"] for file in files if _OWN_FILES.match(file["path"].split("/")[-1])]


def _notes_file(plan: dict, writer: dict, problems: list[dict], written: list[dict]) -> dict:
    """The notes of the project: what was written, what is left to the user, and the security they must add."""
    merged = files_to_merge(written)
    ownership = [
        f"`{endpoint['method']} {endpoint['fullPath']}`"
        for resource in plan["resources"]
        for endpoint in resource["endpoints"]
        if endpoint["ownership"] and not endpoint["declared"]
    ]
    left = [
        f"`{problem['endpoint']}` ({problem['code']})"
        for problem in problems
        if problem["severity"] == "error" and problem.get("endpoint")
    ]
    declared = [
        f"`{endpoint['method']} {endpoint['fullPath']}`"
        for resource in plan["resources"]
        for endpoint in resource["endpoints"]
        if endpoint["declared"]
    ]
    auth = plan["settings"]["auth"]
    unplaced = plan["unplacedErrors"]
    one = len(unplaced) == 1
    needs = writer["needs"](plan)
    return {
        "path": "HTTP-LAYER.md",
        "content": file_text(
            [
                "# HTTP layer",
                "",
                f"The REST API of the controllers, in {writer['name']}, written by Controller2API. The controllers are called as they are: this layer only reads the request, calls them, and answers with the status and the errors of `openapi.json`.",
                "",
                "## Endpoints",
                "",
                [
                    f"- `{endpoint['method']} {endpoint['fullPath']}`: {endpoint['summary']} ({resource['controller']}.{endpoint['operation']}, {_access_text(endpoint)})"
                    for resource in plan["resources"]
                    for endpoint in resource["endpoints"]
                ],
                bool(declared)
                and [
                    "",
                    f"Served by the controllers' own HTTP, as they are: {', '.join(declared)}. Nothing is written for them; their security is the one their controller declares.",
                ],
                bool(left) and ["", f"Left out because their design has an error: {', '.join(left)}."],
                bool(unplaced)
                and [
                    "",
                    f"**To do — errors without a place:** the controllers throw {', '.join(f'`{error["name"]}`' for error in unplaced)}, but the input does not say where {'it lives' if one else 'they live'}. Until {'it is' if one else 'they are'} imported where the code says `TODO`, {'it is' if one else 'they are'} answered as 500.",
                ],
                plan["settings"]["hasApp"]
                and bool(needs)
                and ["", "## What your application needs", "", [f"- {need}" for need in needs]],
                bool(merged)
                and [
                    "",
                    "## If your project already has some of these files",
                    "",
                    f"The minimal application writes {', '.join(f'`{path}`' for path in merged)}. If your project has any of them already (the one DB2CRUD wrote, for example), do not replace it: add to yours what this one brings, its dependencies and its settings.",
                ],
                "",
                "## Security",
                "",
                "- Done here: "
                + "; ".join(
                    lines(
                        auth == "apiKey" and "an API key in the `X-API-Key` header, compared in constant time",
                        auth == "jwt"
                        and "JWT bearer tokens with a fixed algorithm, a required expiry, and audience and issuer when configured",
                        auth == "none" and "no authentication, as chosen: every endpoint is public",
                        plan["settings"]["validation"] != "none" and "unknown fields rejected",
                        "a body limit of 1 MB",
                        "errors without internal details",
                        "security headers",
                        "CORS closed",
                    )
                )
                + ".",
                bool(ownership)
                and f"- **To do — whose object it is:** whether the object a key names belongs to the caller depends on your business. Check it where the code says `TODO(security)`: {', '.join(ownership)}.",
                "- **Not done here:** HTTPS, rate limiting per client, user management and issuing tokens. They depend on where the API runs and on your identity provider.",
                "",
                "## Tests",
                "",
                "The tests call every endpoint over a fake controller: each status, each domain error, the body checks and who may call it. They do not need your services or a database.",
            ]
        ),
    }


def generate_http(
    design: dict, problems: list[dict], surface: dict, contract: dict | None, settings: dict
) -> dict | None:
    """Plans and writes the HTTP layer of a design: the plan and the files, or None without a writer."""
    plan = plan_http(design, problems, surface, contract, settings)
    if not is_written(plan["framework"]):
        return None
    if not plan["resources"]:
        return {"plan": plan, "files": []}
    writer = _writer(plan["framework"])
    title = ", ".join(resource["resource"] for resource in plan["resources"]) + " API"
    written = writer["write"](plan)
    return {
        "plan": plan,
        "files": [
            *written,
            {"path": "openapi.json", "content": open_api_text(build_open_api(plan, title))},
            _notes_file(plan, writer, problems, written),
        ],
    }
