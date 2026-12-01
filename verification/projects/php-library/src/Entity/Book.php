<?php

declare(strict_types=1);

namespace App\Entity;

class Book
{
    private ?int $id = null;
    private string $isbn = '';
    private string $title = '';

    public function getId(): ?int { return $this->id; }
    public function getIsbn(): string { return $this->isbn; }
    public function setIsbn(string $isbn): void { $this->isbn = $isbn; }
    public function getTitle(): string { return $this->title; }
    public function setTitle(string $title): void { $this->title = $title; }
}
