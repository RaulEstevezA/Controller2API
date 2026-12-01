package com.example.shop.controller;

import java.math.BigDecimal;
import java.util.List;

/**
 * Entry point of the operations on Product, as CRUD2Controller writes it: takes what the caller gives, calls
 * ProductService and returns its result. It has nothing of HTTP.
 */
public class ProductController {
    private final ProductService productService;

    public ProductController(ProductService productService) {
        this.productService = productService;
    }

    /** Creates a product. Calls ProductService.createProduct. */
    public ProductRead create(ProductCreate input) {
        return productService.createProduct(input);
    }

    /** The product with this key. Calls ProductService.getProduct. */
    public ProductRead get(Long id) {
        return productService.getProduct(id);
    }

    /** A page of the products. Calls ProductService.listProducts. */
    public List<ProductRead> list(int offset, int limit) {
        return productService.listProducts(offset, limit);
    }

    /** The products with this category id. Calls ProductService.listProductsByCategoryId. */
    public List<ProductRead> listByCategoryId(Long categoryId) {
        return productService.listProductsByCategoryId(categoryId);
    }

    /** Changes a product. Calls ProductService.updatePrice. */
    public ProductRead update(Long id, BigDecimal price) {
        return productService.updatePrice(id, price);
    }

    /** Deletes a product. Calls ProductService.deleteProduct. */
    public void delete(Long id) {
        productService.deleteProduct(id);
    }

    /** An operation of its own of the product. Calls ProductService.archiveProduct. */
    public void archiveProduct(Long id) {
        productService.archiveProduct(id);
    }
}
