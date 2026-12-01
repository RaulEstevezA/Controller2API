<?php

declare(strict_types=1);

namespace App\Controller;

/** What a controller throws when the CRUD finds nothing with the key it was given. */
final class NotFoundException extends \RuntimeException
{
    public function __construct(public readonly string $resource, public readonly mixed $key)
    {
        parent::__construct("No {$resource} has the key " . json_encode($key));
    }
}
