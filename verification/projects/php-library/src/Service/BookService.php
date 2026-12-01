<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Book;

class BookService
{
    public function findOneByIsbn(string $isbn): ?Book { return null; }

    /** @return list<Book> */
    public function listBooks(int $page = 1): array { return []; }

    public function createBook(Book $book): Book { return $book; }

    public function deleteBook(int $id): void {}
}
