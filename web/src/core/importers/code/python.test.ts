/**
 * Tests of the Python reader over code written as real projects write it: dataclasses and Pydantic models,
 * enums, protocols and abstract repositories, SQLAlchemy and Django models.
 */
import { describe, expect, it } from 'vitest'
import type { CodeFile } from '../../code/declarations.ts'
import { pythonReader } from './python.ts'

function read(text: string): CodeFile {
  const result = pythonReader.read(text)
  if (!result.ok) throw new Error(`Not read: ${result.error.code}`)
  return result.file
}

const MODELS = `from dataclasses import dataclass, field
from enum import Enum
import typing

from pydantic import BaseModel, Field


class Status(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"


@dataclass(frozen=True)
class ProductCreate:
    """What a new product needs."""

    sku: str
    price: Decimal
    tags: list[str] = field(default_factory=list)
    MAX_TAGS: typing.ClassVar[int] = 10


class ProductRead(BaseModel):
    id: int
    sku: str = Field(max_length=40)
    status: Status | None = None

    class Config:
        from_attributes = True
`

describe('pythonReader', () => {
  it('reads the imported modules', () => {
    expect(read(MODELS).imports).toEqual(['dataclasses', 'enum', 'typing', 'pydantic'])
    // And the names taken from them, which the generated code imports from the same place
    expect(read('from app.paging import Page, Cursor as PageCursor\nimport os\n\n\nclass A:\n    x: int\n').importedNames).toEqual({
      Page: 'app.paging',
      PageCursor: 'app.paging',
    })
  })

  it('reads enums, dataclasses and Pydantic models with their fields', () => {
    const [status, create, read_, config] = read(MODELS).types
    expect(status).toMatchObject({ name: 'Status', kind: 'enum', enumValues: ['DRAFT', 'PUBLISHED'] })
    expect(create).toMatchObject({
      kind: 'class',
      doc: 'What a new product needs.',
      annotations: [{ name: 'dataclass', args: 'frozen=True' }],
    })
    expect(create.fields.map((item) => [item.name, item.typeText, item.static])).toEqual([
      ['sku', 'str', false],
      ['price', 'Decimal', false],
      ['tags', 'list[str]', false],
      ['MAX_TAGS', 'typing.ClassVar[int]', true],
    ])
    expect(read_.supertypes).toEqual([{ name: 'BaseModel', args: [] }])
    expect(read_.fields.map((item) => [item.name, item.typeText])).toEqual([
      ['id', 'int'],
      ['sku', 'str'],
      ['status', 'Status | None'],
    ])
    expect(config).toMatchObject({ name: 'Config', outer: 'ProductRead', fields: [{ name: 'from_attributes', typeText: '' }] })
  })

  it('reads protocols and abstract classes as interfaces, with their type parameters', () => {
    const [repository, base, generic] = read(`
class ProductRepository(Protocol):
    pass

class Repository(ABC, Generic[T, ID]):
    pass

class Store[T]:
    pass
`).types
    expect(repository).toMatchObject({ kind: 'interface', abstract: false })
    expect(base).toMatchObject({ kind: 'interface', abstract: true, typeParameters: ['T', 'ID'] })
    expect(generic.typeParameters).toEqual(['T'])
  })

  it('reads model fields declared without annotations, as Django writes them', () => {
    const [product] = read(`
class Product(models.Model):
    sku = models.CharField(max_length=40, unique=True)
    price = models.DecimalField(max_digits=10, decimal_places=2)
`).types
    expect(product.supertypes).toEqual([{ name: 'models.Model', args: [] }])
    expect(product.fields.map((item) => [item.name, item.typeText])).toEqual([
      ['sku', ''],
      ['price', ''],
    ])
  })

  it('reads the signatures of methods, never their bodies', () => {
    const [service] = read(`
class ProductService:
    def __init__(self, products: ProductRepository, *, clock: Clock = SYSTEM) -> None:
        self._products = products

    async def get_product(self, product_id: int) -> ProductRead:
        product = await self._products.find_by_id(product_id)
        if product is None:
            raise NotFoundError("product", product_id)
        return ProductRead.model_validate(product)

    def list_products(
        self,
        page: int = 1,
        size: int = 20,
    ) -> Page[ProductRead]:
        ...

    def add_tags(self, product_id: int, *tags: str, **options) -> None: ...

    @staticmethod
    def max_page() -> int:
        return 100

    @classmethod
    def create(cls, settings: Settings) -> "ProductService": ...

    @property
    def products(self) -> ProductRepository:
        return self._products

    def _audit(self, action: str) -> None: ...

    def __repr__(self) -> str: ...
`).types
    expect(service.methods.map((method) => [method.name, method.async, method.static, method.private, method.constructor])).toEqual([
      ['__init__', false, false, false, true],
      ['get_product', true, false, false, false],
      ['list_products', false, false, false, false],
      ['add_tags', false, false, false, false],
      ['max_page', false, true, false, false],
      ['create', false, true, false, false],
      ['_audit', false, false, true, false],
      ['__repr__', false, false, true, false],
    ])
    const [init, get, list, addTags, , create] = service.methods
    expect(init.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['products', 'ProductRepository'],
      ['clock', 'Clock'],
    ])
    expect(get).toMatchObject({ returnsText: 'ProductRead', parameters: [{ name: 'product_id', typeText: 'int' }] })
    expect(list).toMatchObject({
      returnsText: 'Page[ProductRead]',
      parameters: [
        { name: 'page', default: '1' },
        { name: 'size', default: '20' },
      ],
    })
    // A controller that passes the call on keeps the same defaults
    expect(init.parameters[1].default).toBe('SYSTEM')
    expect(addTags.parameters.map((parameter) => [parameter.name, parameter.variadic])).toEqual([
      ['product_id', false],
      ['tags', true],
      ['options', true],
    ])
    expect(create.parameters).toEqual([expect.objectContaining({ name: 'settings' })])
  })

  it('reads the abstract operations of a repository protocol', () => {
    const [repository] = read(`
class ProductRepository(ABC):
    @abstractmethod
    def find_by_id(self, product_id: int) -> Product | None: ...

    @abstractmethod
    async def save(self, product: Product) -> Product:
        raise NotImplementedError
`).types
    expect(repository.methods.map((method) => [method.name, method.returnsText, method.async, method.annotations])).toEqual([
      ['find_by_id', 'Product | None', false, [{ name: 'abstractmethod' }]],
      ['save', 'Product', true, [{ name: 'abstractmethod' }]],
    ])
  })

  it('reads the functions of a module, as Mapper writes its conversions', () => {
    const file = read(
      'from models import User, UserDto\n\n\ndef map_user_dto_to_user(source: UserDto) -> User:\n    return User(id=source.user_id)\n',
    )
    expect(file.functions?.map((fn) => [fn.name, fn.parameters.map((parameter) => parameter.typeText), fn.returnsText])).toEqual([
      ['map_user_dto_to_user', ['UserDto'], 'User'],
    ])
  })

  it('says why a text cannot be read', () => {
    expect(pythonReader.read('')).toEqual({ ok: false, error: { code: 'empty' } })
    expect(pythonReader.read('answer = 42')).toEqual({ ok: false, error: { code: 'noTypes' } })
    expect(pythonReader.read('class A:\n    name = "open\n')).toMatchObject({ ok: false, error: { code: 'unterminatedString', line: 2 } })
  })

  it('recognizes Python among other languages', () => {
    expect(pythonReader.detect(MODELS)).toBeGreaterThan(0.9)
    expect(pythonReader.detect('export class ProductService {\n  list(): Promise<void> {}\n}')).toBe(0)
    expect(pythonReader.detect('public interface ProductRepository {}')).toBe(0)
  })
})
