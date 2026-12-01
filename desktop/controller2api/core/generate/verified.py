"""The combinations of settings that have passed the verification in Docker (verification/README.md): the project
written with them builds, its dependencies pass their audit and its tests pass with the real tools of the framework.
Whether the user already has an application does not change the HTTP layer, so it is not part of a combination
(web: core/generate/verified.ts).

Verified on 2026-11-29: every framework with every authentication and every validation (72 scenarios)."""

from __future__ import annotations

from .settings import ALL_FRAMEWORKS

VERIFIED = {
    f"{framework} {auth} {validation}"
    for framework in ALL_FRAMEWORKS
    for auth in ("jwt", "apiKey", "none")
    for validation in ("http", "rules", "none")
}


def is_verified(framework: str, settings: dict) -> bool:
    """Whether a framework with these settings has passed the verification."""
    return f"{framework} {settings['auth']} {settings['validation']}" in VERIFIED
