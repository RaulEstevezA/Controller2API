package com.example.shop.controller;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;

/** What creates a product, with the rules its values keep. */
public record ProductCreate(
        @Size(min = 3, max = 20) String sku,
        @NotBlank String name,
        @DecimalMin("0") BigDecimal price,
        Long categoryId) {
}
