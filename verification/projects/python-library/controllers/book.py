from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from controllers import Book
from controllers.errors import NotFoundError
from controllers.responses import BookResponse


class BookRepository(Protocol):
    def find_by_isbn(self, isbn: str) -> Any: ...
    def list(self, offset: int, limit: int) -> list[Any]: ...
    def list_by_author_id(self, author_id: int) -> list[Any]: ...
    def save(self, book: Book) -> Any: ...


class BookController:
    """Takes what the caller gives, calls BookRepository, as there is no service for it, and returns its result. It has
    nothing of HTTP: the endpoints go on top of it.
    """

    def __init__(self, book_repository: BookRepository) -> None:
        self._book_repository = book_repository

    def find_by_isbn(self, isbn: str) -> BookResponse:
        """The book with this isbn; NotFoundError when there is none. Calls BookRepository.find_by_isbn."""
        found = self._book_repository.find_by_isbn(isbn)
        if found is None:
            raise NotFoundError("Book", isbn)
        return BookResponse.from_entity(found)

    def list(self, offset: int = 0, limit: int = 50) -> list[BookResponse]:
        """A page of the books. Calls BookRepository.list."""
        return [BookResponse.from_entity(item) for item in self._book_repository.list(offset, limit)]

    def list_by_author_id(self, author_id: int) -> list[BookResponse]:
        """The books with this author id. Calls BookRepository.list_by_author_id."""
        return [BookResponse.from_entity(item) for item in self._book_repository.list_by_author_id(author_id)]

    def create(self, book: Book) -> BookResponse:
        """Creates a book. Calls BookRepository.save."""
        # TODO: there is no service: the checks and the transaction of this write belong in one.
        return BookResponse.from_entity(self._book_repository.save(book))
