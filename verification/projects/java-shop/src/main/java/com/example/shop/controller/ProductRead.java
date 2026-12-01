package com.example.shop.controller;

import java.math.BigDecimal;

/** What the controller returns of a product. */
public record ProductRead(Long id, String sku, String name, BigDecimal price) {
}
