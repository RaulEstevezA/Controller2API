"""The settings of the HTTP layer: the framework, whether the user already has an application of it (decision 21),
the authentication, the validation level (decision 23) and who may call an endpoint that does not say it. Only the
frameworks of the controllers' language are offered (decision 18) (web: core/generate/settings.ts)."""

from __future__ import annotations

# The frameworks of each language, the first one being the default
FRAMEWORKS = {
    "python": ["fastapi", "djangoRest"],
    "java": ["springBoot"],
    "php": ["laravel", "symfony"],
    "csharp": ["aspnetCore"],
    "typescript": ["nestjs", "express"],
}

AUTHS = ("none", "apiKey", "jwt")
VALIDATIONS = ("http", "rules", "none")
ALL_FRAMEWORKS = [framework for frameworks in FRAMEWORKS.values() for framework in frameworks]

DEFAULT_SETTINGS = {
    "framework": None,
    "hasApp": True,
    "auth": "apiKey",
    "validation": "http",
    "defaultAccess": "authenticated",
}


def normalize_settings(value: dict) -> dict:
    """Settings made consistent: a stored value may lack some or hold options that no longer exist."""
    return {
        "framework": value.get("framework") if value.get("framework") in ALL_FRAMEWORKS else None,
        "hasApp": value.get("hasApp") is not False,
        "auth": value.get("auth") if value.get("auth") in AUTHS else DEFAULT_SETTINGS["auth"],
        "validation": value.get("validation")
        if value.get("validation") in VALIDATIONS
        else DEFAULT_SETTINGS["validation"],
        "defaultAccess": "public" if value.get("defaultAccess") == "public" else "authenticated",
    }


def framework_for(language: str, settings: dict) -> str:
    """The framework used for a language: the one chosen when it is of that language, else the first."""
    offered = FRAMEWORKS[language]
    return settings["framework"] if settings.get("framework") in offered else offered[0]
