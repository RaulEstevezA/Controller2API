/**
 * Tests of the PHP reader over code written as real projects write it: Doctrine entities with attributes,
 * Eloquent models, backed enums, readonly DTOs and Symfony and Laravel services.
 */
import { describe, expect, it } from 'vitest'
import type { CodeFile } from '../../code/declarations.ts'
import { phpReader } from './php.ts'

function read(text: string): CodeFile {
  const result = phpReader.read(text)
  if (!result.ok) throw new Error(`Not read: ${result.error.code}`)
  return result.file
}

const ENTITY = `<?php

declare(strict_types=1);

namespace App\\Entity;

use App\\Repository\\ProductRepository;
use Doctrine\\ORM\\Mapping as ORM;
use Symfony\\Component\\Validator\\Constraints\\{Length, NotBlank};

/**
 * A product of the catalogue.
 */
#[ORM\\Entity(repositoryClass: ProductRepository::class)]
#[ORM\\Table(name: 'products')]
class Product extends BaseEntity implements \\JsonSerializable, Auditable
{
    use Timestamps;

    public const MAX_TAGS = 10;

    #[ORM\\Id, ORM\\GeneratedValue, ORM\\Column]
    private ?int $id = null;

    #[ORM\\Column(length: 40, unique: true)]
    #[NotBlank, Length(max: 40)]
    private string $sku;

    private ?Status $status = Status::Draft;

    protected $legacy, $other = [];

    public function getId(): ?int
    {
        return $this->id;
    }
}

enum Status: string
{
    case Draft = 'draft';
    case Published = 'published';

    public function label(): string { return ucfirst($this->value); }
}
`

describe('phpReader', () => {
  it('reads the columns of an Eloquent model from its docblock, not its settings', () => {
    const file = read(
      [
        '<?php',
        'namespace App\\Entities;',
        'use Illuminate\\Database\\Eloquent\\Model;',
        '/**',
        ' * A row of the "categories" table.',
        ' *',
        ' * @property int|null $id',
        ' * @property string $name',
        ' * @property-read string $label',
        ' */',
        'class Category extends Model',
        '{',
        "    protected $table = 'categories';",
        '    public $timestamps = false;',
        '}',
      ].join('\n'),
    )
    expect(file.types[0].fields.map((field) => [field.name, field.typeText])).toEqual([
      ['id', 'int|null'],
      ['name', 'string'],
    ])
  })

  it('reads the namespace and every kind of use', () => {
    const file = read(ENTITY)
    expect(file.module).toBe('App\\Entity')
    expect(file.imports).toEqual([
      'App\\Repository\\ProductRepository',
      'Doctrine\\ORM\\Mapping',
      'Symfony\\Component\\Validator\\Constraints\\Length',
      'Symfony\\Component\\Validator\\Constraints\\NotBlank',
    ])
  })

  it('reads classes with attributes, parents, properties and constants', () => {
    const [product] = read(ENTITY).types
    expect(product).toMatchObject({ name: 'Product', kind: 'class', doc: 'A product of the catalogue.' })
    expect(product.annotations).toEqual([
      { name: 'ORM\\Entity', args: 'repositoryClass: ProductRepository::class' },
      { name: 'ORM\\Table', args: "name: 'products'" },
    ])
    expect(product.supertypes.map((type) => type.name)).toEqual(['BaseEntity', '\\JsonSerializable', 'Auditable'])
    expect(product.fields.map((field) => [field.name, field.typeText, field.static])).toEqual([
      ['MAX_TAGS', '', true],
      ['id', '?int', false],
      ['sku', 'string', false],
      ['status', '?Status', false],
      ['legacy', '', false],
      ['other', '', false],
    ])
    expect(product.fields[2].annotations.map((annotation) => annotation.name)).toEqual(['ORM\\Column', 'NotBlank', 'Length'])
    expect(product.fields[1].type).toEqual({ name: 'int', args: [], nullable: true })
  })

  it('reads backed enums with their cases', () => {
    const [, status] = read(ENTITY).types
    expect(status).toMatchObject({ name: 'Status', kind: 'enum', enumValues: ['Draft', 'Published'] })
  })

  it('reads interfaces, abstract classes, traits and readonly classes', () => {
    const file = read(`<?php
interface ProductRepositoryInterface extends ObjectRepository {}
abstract class Repository {}
trait Timestamps { private ?\\DateTimeImmutable $createdAt = null; }
final readonly class ProductCreate { public function __construct(public string $sku) {} }`)
    expect(file.types.map((type) => [type.name, type.kind, type.abstract])).toEqual([
      ['ProductRepositoryInterface', 'interface', false],
      ['Repository', 'class', true],
      ['Timestamps', 'class', false],
      ['ProductCreate', 'class', false],
    ])
    expect(file.types[2].fields[0]).toMatchObject({ name: 'createdAt', typeText: '?\\DateTimeImmutable' })
  })

  it('reads the signatures of a service, never their bodies, and its promoted dependencies as properties', () => {
    const [service] = read(`<?php
namespace App\\Service;

final class ProductService
{
    public function __construct(
        private readonly ProductRepository $products,
        #[Autowire('%app.page_size%')] private int $pageSize,
        LoggerInterface $logger,
    ) {}

    /**
     * @throws ProductNotFoundException|AccessDeniedException
     */
    public function get(int $id): ProductRead
    {
        $product = $this->products->find($id) ?? throw new ProductNotFoundException($id);
        return ProductRead::fromEntity($product);
    }

    function list(int $page = 1, ?int $size = null): array { return []; }

    public function addTags(int $id, string ...$tags): void {}

    public static function create(ContainerInterface $container): static { return new static(); }

    private function audit(string $action): void {}

    public function __toString(): string { return 'products'; }
}`).types
    expect(service.methods.map((method) => [method.name, method.constructor, method.static, method.private])).toEqual([
      ['__construct', true, false, false],
      ['get', false, false, false],
      ['list', false, false, false],
      ['addTags', false, false, false],
      ['create', false, true, false],
      ['audit', false, false, true],
      ['__toString', false, false, true],
    ])
    const [constructor, get, list, addTags] = service.methods
    expect(constructor.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['products', 'ProductRepository'],
      ['pageSize', 'int'],
      ['logger', 'LoggerInterface'],
    ])
    expect(service.fields.map((field) => field.name)).toEqual(['products', 'pageSize'])
    expect(service.fields[1].annotations).toEqual([{ name: 'Autowire', args: "'%app.page_size%'" }])
    expect(get).toMatchObject({ returnsText: 'ProductRead', parameters: [{ name: 'id', typeText: 'int' }] })
    expect(get.throws.map((type) => type.name)).toEqual(['ProductNotFoundException', 'AccessDeniedException'])
    expect(list.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['page', 'int'],
      ['size', '?int'],
    ])
    expect(addTags.parameters[1]).toMatchObject({ name: 'tags', variadic: true, typeText: 'string' })
  })

  it('reads the abstract operations of a repository interface', () => {
    const [repository] = read(`<?php
interface ProductRepositoryInterface
{
    public function findById(int $id): ?Product;
    /** @return list<Product> */
    public function findAll(): array;
    public function save(Product $product): void;
}`).types
    expect(repository.methods.map((method) => [method.name, method.returnsText])).toEqual([
      ['findById', '?Product'],
      ['findAll', 'array'],
      ['save', 'void'],
    ])
  })

  it('reads strings that span lines, heredocs and nowdocs', () => {
    const [database] = read(`<?php
class TestDatabase
{
    private const CREATE = 'CREATE TABLE products (
  id int NOT NULL
)';
    private const QUERY = <<<SQL
        SELECT 'unclosed FROM products
        SQL;
    private const RAW = <<<'TEXT'
        it's raw
        TEXT;

    public function reset(): void {}
}`).types
    expect(database.fields.map((field) => field.name)).toEqual(['CREATE', 'QUERY', 'RAW'])
    expect(database.methods.map((method) => method.name)).toEqual(['reset'])
  })

  it('takes the generic arguments of parent types from the docblock', () => {
    const [repository] = read(`<?php
/**
 * @extends ServiceEntityRepository<Product>
 * @implements \\IteratorAggregate<int, Product>
 */
class ProductRepository extends ServiceEntityRepository implements \\IteratorAggregate {}`).types
    expect(repository.supertypes).toEqual([
      { name: 'ServiceEntityRepository', args: [{ name: 'Product', args: [] }] },
      {
        name: '\\IteratorAggregate',
        args: [
          { name: 'int', args: [] },
          { name: 'Product', args: [] },
        ],
      },
    ])
  })

  it('takes what a method returns from its docblock when the signature says less', () => {
    const [service] = read(`<?php
final class ProductService
{
    public function __construct(private readonly ProductRepository $products, public int $limit = 50) {}

    /** @return list<Product> */
    public function listProducts(int $offset = 0): array { return []; }

    /** @return Page<Product> */
    public function page(): Page { return new Page(); }
}`).types
    expect(service.final).toBe(true)
    const [constructor, list, page] = service.methods
    expect(list.returns).toEqual({ name: 'list', args: [{ name: 'Product', args: [] }] })
    expect(list.returnsText).toBe('array')
    expect(page.returns).toEqual({ name: 'Page', args: [{ name: 'Product', args: [] }] })
    // Defaults are kept, and which promoted properties can be read from outside
    expect(list.parameters[0].default).toBe('0')
    expect(constructor.parameters[1].default).toBe('50')
    expect(service.fields.map((field) => [field.name, field.public, field.readonly ?? false])).toEqual([
      ['products', false, true],
      ['limit', true, false],
    ])
  })

  it('says why a text cannot be read', () => {
    expect(phpReader.read('')).toEqual({ ok: false, error: { code: 'empty' } })
    expect(phpReader.read('<?php\necho "hello";')).toEqual({ ok: false, error: { code: 'noTypes' } })
  })

  it('recognizes PHP among other languages', () => {
    expect(phpReader.detect(ENTITY)).toBeGreaterThan(0.9)
    expect(phpReader.detect('namespace Shop;\npublic class Product { public int Id { get; set; } }')).toBe(0)
  })
})
