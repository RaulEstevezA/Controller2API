package com.example.shop.controller;

import java.math.BigDecimal;
import java.util.List;
import org.springframework.stereotype.Service;

/**
 * The service the controller calls. In a real project DB2CRUD writes it; here it only lets the application start,
 * as the tests of the HTTP layer replace the controller with a fake.
 */
@Service
public class ProductService {
    public ProductRead createProduct(ProductCreate input) {
        throw new UnsupportedOperationException();
    }

    public ProductRead getProduct(Long id) {
        throw new NotFoundException("Product", id);
    }

    public List<ProductRead> listProducts(int offset, int limit) {
        return List.of();
    }

    public List<ProductRead> listProductsByCategoryId(Long categoryId) {
        return List.of();
    }

    public ProductRead updatePrice(Long id, BigDecimal price) {
        throw new NotFoundException("Product", id);
    }

    public void deleteProduct(Long id) {
    }

    public void archiveProduct(Long id) {
    }
}
