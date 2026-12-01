from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

class NotFoundError(Exception):
    """No row has the key a controller was given."""

    def __init__(self, resource: str, key: object) -> None:
        super().__init__(f"No {resource} has the key {key!r}")
        self.resource = resource
        self.key = key
