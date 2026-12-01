<?php

declare(strict_types=1);

namespace App\Controller;

use App\Api\BookMapper;
use App\Api\BookResponse;
use App\Api\CreateBookRequest;
use App\Entity\Book;
use App\Service\BookService;

/**
 * Entry point of the operations on Book: takes what the caller gives, calls BookService and returns its result. It has
 * nothing of HTTP: the endpoints go on top of it.
 */
final class BookController
{
    public function __construct(private readonly BookService $bookService)
    {
    }

    /** The book with this isbn; NotFoundException when there is none. Calls BookService::findOneByIsbn. */
    public function findByIsbn(string $isbn): BookResponse
    {
        $found = $this->bookService->findOneByIsbn($isbn) ?? throw new NotFoundException('Book', $isbn);

        return BookMapper::toBookResponse($found);
    }

    /**
     * The books. Calls BookService::listBooks.
     *
     * @return list<BookResponse>
     */
    public function list(int $page = 1): array
    {
        return array_map(BookMapper::toBookResponse(...), $this->bookService->listBooks($page));
    }

    /** Creates a book. Calls BookService::createBook. */
    public function create(CreateBookRequest $request): BookResponse
    {
        return BookMapper::toBookResponse($this->bookService->createBook(BookMapper::toBook($request)));
    }

    /** Deletes a book. Calls BookService::deleteBook. */
    public function delete(int $id): void
    {
        $this->bookService->deleteBook($id);
    }
}
