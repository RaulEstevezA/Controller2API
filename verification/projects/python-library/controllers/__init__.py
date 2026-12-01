"""The library's entities, as DB2CRUD would write them, with the rules their values keep."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from pydantic import Field


@dataclass
class Book:
    isbn: Annotated[str, Field(min_length=10, max_length=13)]
    title: Annotated[str, Field(max_length=80)]
    author_id: int
    available: bool = True
