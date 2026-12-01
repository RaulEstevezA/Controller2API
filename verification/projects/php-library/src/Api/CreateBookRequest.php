<?php

declare(strict_types=1);

namespace App\Api;

use Symfony\Component\Validator\Constraints as Assert;

/** What creates a book, with the rules its values keep. */
final readonly class CreateBookRequest
{
    public function __construct(
        #[Assert\Length(min: 10, max: 13)]
        public string $isbn,
        #[Assert\Length(max: 80)]
        public string $title,
    ) {
    }
}
