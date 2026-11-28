"""What every code reader shares: the result of a reading and the place of an error (web: core/code/reader.ts).

A reader is a module with `ID`, `detect(text) -> float` and `read(text) -> dict`: `{"ok": True, "file": …}` or
`{"ok": False, "error": {"code", "line"?, "column"?}}`."""


def position_at(text: str, index: int) -> dict:
    """The 1-based line and column of a character of a text, to place an error."""
    before = text[:index]
    return {"line": len(before.split("\n")), "column": index - before.rfind("\n")}
