/**
 * Tests of the C# reader over code written as real projects write it: EF Core entities, records as DTOs,
 * repository interfaces and services of ASP.NET Core applications.
 */
import { describe, expect, it } from 'vitest'
import type { CodeFile } from '../../code/declarations.ts'
import { csharpReader } from './csharp.ts'

function read(text: string): CodeFile {
  const result = csharpReader.read(text)
  if (!result.ok) throw new Error(`Not read: ${result.error.code}`)
  return result.file
}

const MODELS = `using System.ComponentModel.DataAnnotations;
using static System.Math;
using Json = System.Text.Json;

namespace Shop.Products;

/// <summary>A product of the catalogue.</summary>
[Table("products")]
public class Product : EntityBase, IAuditable
{
    public const int MaxTags = 10;
    private readonly List<string> _tags = new();

    [Key]
    public int Id { get; set; }

    [Required, MaxLength(40)]
    public string Sku { get; init; } = "";

    public decimal? Price { get; private set; }

    public string Label => $"{Sku} ({Price})";

    public ICollection<Tag> Tags { get; } = new List<Tag>();
}

public record ProductCreate([property: Required] string Sku, decimal Price, IReadOnlyList<string>? Tags = null);

public readonly record struct Money(decimal Amount, string Currency);

public enum Status : byte { Draft = 1, Published, [Obsolete] Archived }
`

describe('csharpReader', () => {
  it('reads the namespace and the usings', () => {
    const file = read(MODELS)
    expect(file.module).toBe('Shop.Products')
    expect(file.imports).toEqual(['System.ComponentModel.DataAnnotations', 'System.Math', 'System.Text.Json'])
  })

  it('reads classes with attributes, base types, properties and fields', () => {
    const [product] = read(MODELS).types
    expect(product).toMatchObject({ name: 'Product', kind: 'class', doc: 'A product of the catalogue.' })
    expect(product.annotations).toEqual([{ name: 'Table', args: '"products"' }])
    expect(product.supertypes.map((type) => type.name)).toEqual(['EntityBase', 'IAuditable'])
    expect(product.fields.map((field) => [field.name, field.typeText, field.static])).toEqual([
      ['MaxTags', 'int', true],
      ['_tags', 'List<string>', false],
      ['Id', 'int', false],
      ['Sku', 'string', false],
      ['Price', 'decimal?', false],
      ['Label', 'string', false],
      ['Tags', 'ICollection<Tag>', false],
    ])
    expect(product.fields[3].annotations).toEqual([{ name: 'Required' }, { name: 'MaxLength', args: '40' }])
    expect(product.fields[4].type).toEqual({ name: 'decimal', args: [], nullable: true })
    // Which ones an object initializer can set from outside
    expect(product.fields.map((field) => [field.name, field.public, field.readonly ?? false])).toMatchObject([
      ['MaxTags', true, true],
      ['_tags', false, true],
      ['Id', true, false],
      ['Sku', true, false],
      ['Price', true, true],
      ['Label', true, true],
      ['Tags', true, true],
    ])
  })

  it('reads positional records as types whose parameters are their properties', () => {
    const [, create, money] = read(MODELS).types
    expect(create).toMatchObject({ name: 'ProductCreate', kind: 'record' })
    expect(create.fields.map((field) => [field.name, field.typeText])).toEqual([
      ['Sku', 'string'],
      ['Price', 'decimal'],
      ['Tags', 'IReadOnlyList<string>?'],
    ])
    expect(create.fields[0].annotations).toEqual([{ name: 'Required' }])
    expect(money).toMatchObject({ name: 'Money', kind: 'record', fields: [{ name: 'Amount' }, { name: 'Currency' }] })
  })

  it('reads enums, nested types and block namespaces', () => {
    const file = read(`
namespace Shop {
    public class Order<TKey> where TKey : struct {
        public TKey Id { get; set; }
        public enum State { Open, Closed }
    }
}`)
    expect(file.module).toBe('Shop')
    const [order, state] = file.types
    expect(order).toMatchObject({ typeParameters: ['TKey'], fields: [{ name: 'Id' }] })
    expect(state).toMatchObject({ kind: 'enum', outer: 'Order', enumValues: ['Open', 'Closed'] })
    expect(read(MODELS).types[3]).toMatchObject({ name: 'Status', enumValues: ['Draft', 'Published', 'Archived'] })
  })

  it('reads the signatures of a service and of a repository interface, never their bodies', () => {
    const [repository, service] = read(`
public interface IProductRepository : IRepository<Product, int>
{
    Task<Product?> FindByIdAsync(int id, CancellationToken cancellationToken = default);
    IAsyncEnumerable<Product> ListAsync();
    void Add(Product product);
}

public sealed class ProductService(IProductRepository products, ILogger<ProductService> logger) : IProductService
{
    public async Task<ProductRead> GetAsync(int id, CancellationToken ct = default)
    {
        var product = await products.FindByIdAsync(id, ct) ?? throw new NotFoundException(nameof(Product), id);
        return ProductRead.From(product);
    }

    public Task<IReadOnlyList<ProductRead>> ListAsync(int page = 1, int size = 20) => Query(page, size);

    public void AddTags(int id, params string[] tags) { }

    public static ProductService Create(IServiceProvider provider) => throw new NotImplementedException();

    private Task<IReadOnlyList<ProductRead>> Query(int page, int size) => null!;

    Task Audit(string action) => Task.CompletedTask;

    public T Map<T>(Product product) where T : class => default!;

    Task IProductService.ResetAsync() => Task.CompletedTask;
}`).types
    expect(repository.methods.map((method) => [method.name, method.returnsText, method.async, method.private])).toEqual([
      ['FindByIdAsync', 'Task<Product?>', true, false],
      ['ListAsync', 'IAsyncEnumerable<Product>', true, false],
      ['Add', 'void', false, false],
    ])
    expect(repository.methods[0].parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['id', 'int'],
      ['cancellationToken', 'CancellationToken'],
    ])
    expect(service.methods.map((method) => [method.name, method.constructor, method.async, method.static, method.private])).toEqual([
      ['ProductService', true, false, false, false],
      ['GetAsync', false, true, false, false],
      ['ListAsync', false, true, false, false],
      ['AddTags', false, false, false, false],
      ['Create', false, false, true, false],
      ['Query', false, true, false, true],
      ['Audit', false, true, false, true],
      ['Map', false, false, false, false],
      ['ResetAsync', false, true, false, false],
    ])
    const [constructor, , , addTags, , , , map] = service.methods
    expect(constructor.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['products', 'IProductRepository'],
      ['logger', 'ILogger<ProductService>'],
    ])
    expect(addTags.parameters[1]).toMatchObject({ name: 'tags', variadic: true, typeText: 'string[]' })
    expect(map.typeParameters).toEqual(['T'])
  })

  it('reads classic constructors and keeps the fields they fill', () => {
    const [service] = read(`
public class OrderService
{
    private readonly IOrderRepository _orders;
    public OrderService(IOrderRepository orders) { _orders = orders; }
}`).types
    expect(service.fields.map((field) => field.name)).toEqual(['_orders'])
    expect(service.methods).toEqual([expect.objectContaining({ name: 'OrderService', constructor: true, private: false })])
  })

  it('says why a text cannot be read', () => {
    expect(csharpReader.read('')).toEqual({ ok: false, error: { code: 'empty' } })
    expect(csharpReader.read('using System;')).toEqual({ ok: false, error: { code: 'noTypes' } })
  })

  it('recognizes C# among other languages', () => {
    expect(csharpReader.detect(MODELS)).toBeGreaterThan(0.9)
    expect(csharpReader.detect('package app;\npublic class Product {}')).toBe(0)
    expect(csharpReader.detect('export interface Product { id: number }')).toBe(0)
  })
})
