/**
 * Tests of the Java reader over code written as real projects write it: Spring Data repositories, services
 * with constructor injection, records as DTOs, JPA entities and enums.
 */
import { describe, expect, it } from 'vitest'
import type { CodeFile } from '../../code/declarations.ts'
import { javaReader } from './java.ts'

function read(text: string): CodeFile {
  const result = javaReader.read(text)
  if (!result.ok) throw new Error(`Not read: ${result.error.code}`)
  return result.file
}

const REPOSITORY = `package com.example.shop.repositories;

import com.example.shop.entities.Product;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

/** Products of the catalogue. */
public interface ProductRepository extends JpaRepository<Product, Long> {
    Optional<Product> findBySku(String sku);

    List<Product> findByCategoryIdOrderByNameAsc(Long categoryId);
}
`

const SERVICE = `package com.example.shop.services;

import static java.util.Objects.requireNonNull;

@Service
@Transactional(readOnly = true)
public class ProductService {
    private static final int MAX_PAGE = 100;
    private final ProductRepository products;

    public ProductService(ProductRepository products) {
        this.products = requireNonNull(products);
    }

    public ProductRead getProduct(Long id) throws NotFoundException {
        return products.findById(id).map(ProductRead::from).orElseThrow(() -> new NotFoundException("product", id));
    }

    @Transactional
    public ProductRead createProduct(@Valid ProductCreate input) {
        if (input.price().signum() < 0) { throw new ValidationFailedException("price"); }
        return ProductRead.from(products.save(input.toEntity()));
    }

    public Page<ProductRead> listProducts(int page, int size) { return null; }

    public void addTags(Long id, String... tags) {}

    private void audit(String action) {}

    public <T extends ProductView> List<T> project(Class<T> view) { return List.of(); }
}
`

describe('javaReader', () => {
  it('reads the package, the imports and an interface with its generic supertype', () => {
    const file = read(REPOSITORY)
    expect(file.module).toBe('com.example.shop.repositories')
    expect(file.imports).toContain('org.springframework.data.jpa.repository.JpaRepository')
    const [repository] = file.types
    expect(repository).toMatchObject({ name: 'ProductRepository', kind: 'interface', doc: 'Products of the catalogue.' })
    expect(repository.supertypes).toEqual([
      {
        name: 'JpaRepository',
        args: [
          { name: 'Product', args: [] },
          { name: 'Long', args: [] },
        ],
      },
    ])
    expect(repository.methods.map((method) => method.name)).toEqual(['findBySku', 'findByCategoryIdOrderByNameAsc'])
    expect(repository.methods[0]).toMatchObject({
      returnsText: 'Optional<Product>',
      parameters: [{ name: 'sku', typeText: 'String', variadic: false }],
    })
  })

  it('reads the signatures of a service, never its bodies', () => {
    const [service] = read(SERVICE).types
    expect(service.annotations).toEqual([{ name: 'Service' }, { name: 'Transactional', args: 'readOnly = true' }])
    expect(service.methods.map((method) => method.name)).toEqual([
      'ProductService',
      'getProduct',
      'createProduct',
      'listProducts',
      'addTags',
      'audit',
      'project',
    ])
    const [constructor, get, create, list, addTags, audit, project] = service.methods
    expect(constructor).toMatchObject({
      constructor: true,
      returns: null,
      parameters: [{ name: 'products', typeText: 'ProductRepository' }],
    })
    expect(get.throws).toEqual([{ name: 'NotFoundException', args: [] }])
    expect(create.annotations).toEqual([{ name: 'Transactional' }])
    expect(create.parameters[0].annotations).toEqual([{ name: 'Valid' }])
    expect(list).toMatchObject({ returnsText: 'Page<ProductRead>', parameters: [{ name: 'page' }, { name: 'size' }] })
    expect(addTags.parameters[1]).toMatchObject({ name: 'tags', variadic: true, typeText: 'String...' })
    expect(audit.private).toBe(true)
    expect(project.typeParameters).toEqual(['T'])
  })

  it('keeps fields with their modifiers and where they are', () => {
    const [service] = read(SERVICE).types
    expect(service.fields).toEqual([
      expect.objectContaining({ name: 'MAX_PAGE', static: true, typeText: 'int' }),
      expect.objectContaining({ name: 'products', static: false, typeText: 'ProductRepository', source: { line: 9, column: 5 } }),
    ])
  })

  it('reads records as types whose components are their fields', () => {
    const [record] = read('public record ProductCreate(@NotBlank @Size(max = 40) String sku, BigDecimal price, List<String> tags) {}').types
    expect(record.kind).toBe('record')
    expect(record.fields.map((field) => [field.name, field.typeText])).toEqual([
      ['sku', 'String'],
      ['price', 'BigDecimal'],
      ['tags', 'List<String>'],
    ])
    expect(record.fields[0].annotations).toEqual([{ name: 'NotBlank' }, { name: 'Size', args: 'max = 40' }])
  })

  it('reads entities, enums with bodies and nested types', () => {
    const file = read(`
@Entity
public class Order {
    @Id @GeneratedValue private Long id;
    private Status status = Status.NEW;
    private int quantity, reserved;

    public enum Status {
        NEW("new"), PAID("paid") { @Override boolean open() { return false; } };
        private final String code;
        Status(String code) { this.code = code; }
        boolean open() { return true; }
    }
}`)
    const [order, status] = file.types
    expect(order.fields.map((field) => field.name)).toEqual(['id', 'status', 'quantity', 'reserved'])
    expect(order.fields[0].annotations.map((annotation) => annotation.name)).toEqual(['Id', 'GeneratedValue'])
    // Private fields are set through their setters; public ones (Panache) directly
    expect(order.fields[0].public).toBe(false)
    expect(read('public class Tag extends PanacheEntity { public String name; }').types[0].fields[0].public).toBe(true)
    expect(status).toMatchObject({ name: 'Status', kind: 'enum', outer: 'Order', enumValues: ['NEW', 'PAID'] })
    expect(status.methods.map((method) => method.name)).toEqual(['Status', 'open'])
  })

  it('reads abstract classes, several supertypes and generic types', () => {
    const [base] = read(
      'public abstract class CrudService<T, ID extends Serializable> extends BaseService implements Auditable, Closeable {}',
    ).types
    expect(base).toMatchObject({ abstract: true, typeParameters: ['T', 'ID'] })
    expect(base.supertypes.map((type) => type.name)).toEqual(['BaseService', 'Auditable', 'Closeable'])
  })

  it('says why a text cannot be read', () => {
    expect(javaReader.read('  ')).toEqual({ ok: false, error: { code: 'empty' } })
    expect(javaReader.read('int x = 1;')).toEqual({ ok: false, error: { code: 'noTypes' } })
    expect(javaReader.read('class A {\n  String s = "open;\n}')).toEqual({
      ok: false,
      error: { code: 'unterminatedString', line: 2, column: 14 },
    })
  })

  it('recognizes Java among other languages', () => {
    expect(javaReader.detect(REPOSITORY)).toBeGreaterThan(0.9)
    expect(javaReader.detect('export class ProductService {}')).toBe(0)
    expect(javaReader.detect('class ProductService:\n    pass')).toBe(0)
  })
})
