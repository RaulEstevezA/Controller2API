<?php

declare(strict_types=1);

namespace App\Api;

use App\Entity\Book;

final class BookMapper
{
    public static function toBook(CreateBookRequest $source): Book
    {
        $target = new Book();
        $target->setIsbn($source->isbn);
        $target->setTitle($source->title);
        return $target;
    }

    public static function toBookResponse(Book $source): BookResponse
    {
        return new BookResponse($source->getId(), $source->getTitle(), null);
    }
}
