"""Analysis of a controller surface: for every component, its resource and key and what each operation does. The
single entry point of the analysis stage (web: core/analysis/analyze.ts)."""

from __future__ import annotations

from .operations import classify_component
from .resource import resource_of


def _waits(confidence: str) -> bool:
    return confidence in ("review", "conflict")


def analyze_surface(surface: dict) -> dict:
    """Analyses every component of a surface, with the count of what waits for the user."""
    type_names = [type_["name"] for type_ in surface["types"]]
    components = []
    for component in surface["components"]:
        resource = resource_of(component, surface["types"])
        components.append(
            {
                "component": component,
                "resource": resource,
                "operations": classify_component(component, resource, type_names),
            }
        )
    return {"components": components, "pending": count_pending(components)}


def count_pending(components: list[dict]) -> int:
    """Proposals in review or in conflict: the resource, the key and the operations of every component."""
    pending = 0
    for item in components:
        resource = item["resource"]
        if resource and _waits(resource["confidence"]):
            pending += 1
        if resource and resource.get("key") and _waits(resource["key"]["confidence"]):
            pending += 1
        pending += sum(1 for operation in item["operations"] if _waits(operation["confidence"]))
    return pending
