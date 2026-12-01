package com.example.shop.controller;

/** No row has the key a controller was given. */
public class NotFoundException extends RuntimeException {
    public NotFoundException(String resource, Object key) {
        super("No " + resource + " has the key " + key);
    }
}
