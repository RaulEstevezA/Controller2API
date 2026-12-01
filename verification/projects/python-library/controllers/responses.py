from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from controllers import Book


@dataclass(frozen=True)
class BookResponse:
    """What the controllers return of a Book: its values, apart from the entity."""

    isbn: str
    title: str
    author_id: int
    available: bool

    @classmethod
    def from_entity(cls, book: Book) -> "BookResponse":
        """The response of a Book."""
        return cls(isbn=book.isbn, title=book.title, author_id=book.author_id, available=book.available)
