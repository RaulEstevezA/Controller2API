"""Registry of the languages Controller2API reads: each one pairs its code reader with its vocabulary
(web: core/importers/code/registry.ts)."""

from __future__ import annotations

from ...surface.build import VOCABULARIES, build_surface
from . import csharp, java, php, python, typescript

# Every language, in the order they are offered
LANGUAGES = [python, typescript, java, csharp, php]

# Below this, no reader is sure enough of a text to choose its language for the user
DETECTION_THRESHOLD = 0.5


def language_of(language_id: str):
    return next(language for language in LANGUAGES if language.ID == language_id)


def detect_language(text: str):
    """The reader of the language a text is most likely written in, or None."""
    best = None
    best_score = 0.0
    for language in LANGUAGES:
        score = language.detect(text)
        if score >= DETECTION_THRESHOLD and (best is None or score > best_score):
            best, best_score = language, score
    return best


def detect_language_id(text: str) -> str | None:
    language = detect_language(text)
    return language.ID if language else None


def read_surface(sources: list[dict], language_id: str | None = None) -> dict:
    """Reads the controller surface of some source texts written in one language."""
    language = (
        language_of(language_id) if language_id else detect_language("\n".join(source["text"] for source in sources))
    )
    if language is None:
        return {"ok": False, "error": {"code": "unknownLanguage"}}
    files: list[dict] = []
    last_empty = None
    for source in sources:
        result = language.read(source["text"])
        if result["ok"]:
            files.append({**result["file"], "name": source["name"]} if source.get("name") else result["file"])
        elif result["error"]["code"] in ("empty", "noTypes"):
            last_empty = {"error": result["error"], "source": source.get("name")}
        else:
            failure = {"ok": False, "error": result["error"]}
            if source.get("name") is not None:
                failure["source"] = source["name"]
            return failure
    if not files:
        failure = {"ok": False, "error": last_empty["error"] if last_empty else {"code": "empty"}}
        if last_empty and last_empty["source"] is not None:
            failure["source"] = last_empty["source"]
        return failure
    return {"ok": True, "surface": build_surface(files, VOCABULARIES[language.ID])}
