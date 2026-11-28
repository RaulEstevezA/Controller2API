/**
 * Tests of the TypeScript reader over code written as real projects write it: NestJS services with injected
 * repositories, TypeORM entities, repository interfaces, DTOs as types and services of arrow functions.
 */
import { describe, expect, it } from 'vitest'
import type { CodeFile } from '../../code/declarations.ts'
import { typescriptReader } from './typescript.ts'

function read(text: string): CodeFile {
  const result = typescriptReader.read(text)
  if (!result.ok) throw new Error(`Not read: ${result.error.code}`)
  return result.file
}

const NEST_SERVICE = `import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { Product } from './product.entity'

/** Products of the catalogue. */
@Injectable()
export class ProductService {
  private readonly maxPage = 100

  constructor(
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly events: EventBus,
  ) {}

  async findOne(id: number): Promise<ProductRead> {
    const product = await this.products.findOneBy({ id })
    if (!product) throw new NotFoundException(\`Product \${id}\`)
    return toRead(product)
  }

  async create(@Body() input: CreateProductDto): Promise<ProductRead> {
    return toRead(await this.products.save(this.products.create(input)))
  }

  list(page = 1, size?: number): Promise<Page<ProductRead>> { return this.paginate(page, size ?? 20) }

  remove = async (id: number): Promise<void> => { await this.products.delete(id) }

  private paginate(page: number, size: number): Promise<Page<ProductRead>> { return null! }

  get total(): number { return 0 }

  static of(): ProductService { return null! }
}
`

describe('typescriptReader', () => {
  it('reads the imports and a decorated class with its supertypes', () => {
    const file = read(NEST_SERVICE)
    expect(file.imports).toEqual(['@nestjs/common', '@nestjs/typeorm', 'typeorm', './product.entity'])
    const [service] = file.types
    expect(service).toMatchObject({ name: 'ProductService', kind: 'class', doc: 'Products of the catalogue.' })
    expect(service.annotations).toEqual([{ name: 'Injectable', args: '' }])
  })

  it('reads methods, arrow function properties and the constructor, never their bodies', () => {
    const [service] = read(NEST_SERVICE).types
    expect(service.methods.map((method) => [method.name, method.async, method.private, method.static])).toEqual([
      ['constructor', false, false, false],
      ['findOne', true, false, false],
      ['create', true, false, false],
      ['list', true, false, false],
      ['remove', true, false, false],
      ['paginate', true, true, false],
      ['of', false, false, true],
    ])
    const [constructor, findOne, create, list, remove] = service.methods
    expect(constructor.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['products', 'Repository<Product>'],
      ['events', 'EventBus'],
    ])
    expect(constructor.parameters[0].annotations).toEqual([{ name: 'InjectRepository', args: 'Product' }])
    expect(findOne).toMatchObject({ returnsText: 'Promise<ProductRead>', parameters: [{ name: 'id', typeText: 'number' }] })
    expect(create.parameters[0].annotations).toEqual([{ name: 'Body', args: '' }])
    expect(list.parameters.map((parameter) => [parameter.name, parameter.typeText])).toEqual([
      ['page', ''],
      ['size', 'number'],
    ])
    // Defaults and optional parameters are kept: a controller that passes the call on takes them the same way
    expect(list.parameters.map((parameter) => [parameter.default, parameter.optional])).toEqual([
      ['1', undefined],
      [undefined, true],
    ])
    expect(remove).toMatchObject({ returnsText: 'Promise<void>', parameters: [{ name: 'id' }] })
  })

  it('takes constructor parameter properties as fields, next to the declared ones', () => {
    const [service] = read(NEST_SERVICE).types
    expect(service.fields.map((field) => [field.name, field.typeText])).toEqual([
      ['maxPage', ''],
      ['products', 'Repository<Product>'],
      ['events', 'EventBus'],
    ])
  })

  it('reads interfaces with method signatures and function-typed properties', () => {
    const [repository] = read(`
export interface UserRepository extends BaseRepository<User, string> {
  findById(id: string): Promise<User | null>
  findByEmail?(email: string): Promise<User | undefined>;
  save: (user: User) => Promise<User>
  readonly count: number
  [key: string]: unknown
}`).types
    expect(repository).toMatchObject({ kind: 'interface', supertypes: [{ name: 'BaseRepository' }] })
    expect(repository.methods.map((method) => [method.name, method.returnsText, method.async])).toEqual([
      ['findById', 'Promise<User | null>', true],
      ['findByEmail', 'Promise<User | undefined>', true],
      ['save', 'Promise<User>', true],
    ])
    expect(repository.fields.map((field) => field.name)).toEqual(['count'])
  })

  it('reads object types as types with fields and unions of strings as enums', () => {
    const file = read(`
export type CreateProductDto = { sku: string; price: number; tags?: readonly string[] }
export type Status = 'draft' | 'published'
export type Handler = (event: Event) => void
export enum Role { Admin = 'admin', Editor = 'editor' }`)
    expect(file.types.map((type) => [type.name, type.kind])).toEqual([
      ['CreateProductDto', 'interface'],
      ['Status', 'enum'],
      ['Role', 'enum'],
    ])
    expect(file.types[0].fields.map((field) => [field.name, field.typeText])).toEqual([
      ['sku', 'string'],
      ['price', 'number'],
      ['tags', 'readonly string[]'],
    ])
    expect(file.types[1].enumValues).toEqual(['draft', 'published'])
    expect(file.types[2].enumValues).toEqual(['Admin', 'Editor'])
  })

  it('reads TypeORM entities with their decorators and generic classes', () => {
    const [entity, base] = read(`
@Entity('products')
export class Product {
  @PrimaryGeneratedColumn() id!: number
  @Column({ length: 40, unique: true }) sku!: string
}
export abstract class CrudService<T extends { id: number }, ID = number> {}`).types
    expect(entity.annotations).toEqual([{ name: 'Entity', args: "'products'" }])
    expect(entity.fields.map((field) => [field.name, field.annotations.map((annotation) => annotation.name)])).toEqual([
      ['id', ['PrimaryGeneratedColumn']],
      ['sku', ['Column']],
    ])
    expect(base).toMatchObject({ abstract: true, typeParameters: ['T', 'ID'] })
  })

  it('reads the functions of a module, as Mapper writes its conversions', () => {
    const file = read(`import type { User, UserDto } from './models'

export function mapUserDtoToUser(source: UserDto): User {
  return { id: source.userId }
}
`)
    expect(file.types).toEqual([])
    expect(file.functions?.map((fn) => [fn.name, fn.parameters.map((parameter) => parameter.typeText), fn.returnsText])).toEqual([
      ['mapUserDtoToUser', ['UserDto'], 'User'],
    ])
  })

  it('says why a text cannot be read', () => {
    expect(typescriptReader.read('')).toEqual({ ok: false, error: { code: 'empty' } })
    expect(typescriptReader.read('export const answer = 42')).toEqual({ ok: false, error: { code: 'noTypes' } })
  })

  it('recognizes TypeScript among other languages', () => {
    expect(typescriptReader.detect(NEST_SERVICE)).toBeGreaterThan(0.9)
    expect(typescriptReader.detect('package app;\npublic interface ProductRepository extends JpaRepository<Product, Long> {}')).toBe(0)
  })
})
