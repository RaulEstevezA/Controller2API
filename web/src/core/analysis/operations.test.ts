/**
 * Tests of the classification of operations (decision 4), over code in the five languages.
 */
import { describe, expect, it } from 'vitest'
import { readSurface } from '../importers/code/registry.ts'
import type { LanguageId } from '../surface/types.ts'
import { classifyComponent } from './operations.ts'
import { resourceOf } from './resource.ts'

/** `name: kind confidence` of every operation of the first component. */
function kinds(text: string, language: LanguageId) {
  const result = readSurface([{ text }], language)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  const [component] = result.surface.components
  const resource = resourceOf(component, result.surface.types)
  return Object.fromEntries(
    classifyComponent(
      component,
      resource,
      result.surface.types.map((type) => type.name),
    ).map((analysis) => [analysis.operation.name, `${analysis.kind} ${analysis.confidence}`]),
  )
}

const ENTITY = '@Entity class Product { @Id Long id; String sku; Long categoryId; Status status; }'

describe('classify', () => {
  it('reads a hand-written Java controller whose names and signatures agree', () => {
    expect(
      kinds(
        `${ENTITY}
class ProductController {
  public Product createProduct(ProductCreate input) { return null; }
  public Product getProduct(Long id) { return null; }
  public Optional<Product> findBySku(String sku) { return null; }
  public List<Product> listProducts() { return null; }
  public List<Product> findByCategoryId(Long categoryId) { return null; }
  public Page<Product> searchByStatus(Status status, Pageable pageable) { return null; }
  public Product updateProduct(Long id, ProductUpdate changes) { return null; }
  public void deleteProduct(Long id) {}
  public void archiveProduct(Long id) {}
}`,
        'java',
      ),
    ).toEqual({
      createProduct: 'create probable',
      getProduct: 'get probable',
      findBySku: 'find probable',
      listProducts: 'list probable',
      findByCategoryId: 'listByParent probable',
      searchByStatus: 'list probable',
      updateProduct: 'update probable',
      deleteProduct: 'delete probable',
      archiveProduct: 'custom none',
    })
  })

  it('reads links between resources, lists by a parent and lists sorted by a field', () => {
    expect(
      kinds(
        `${ENTITY}\n@Entity class Tag { @Id Long id; }\n@Entity class Category { @Id Long id; }
class ProductController {
  public void addTag(Long productId, Long tagId) {}
  public void removeTag(Long productId, Long tagId) {}
  public Product addProduct(ProductCreate input) { return null; }
  public List<Product> listProductsByCategoryId(Long categoryId) { return null; }
  public List<Product> findByCategoryIdOrderBySkuAsc(Long categoryId) { return null; }
}`,
        'java',
      ),
    ).toEqual({
      addTag: 'link probable',
      removeTag: 'unlink probable',
      addProduct: 'create probable',
      listProductsByCategoryId: 'listByParent probable',
      findByCategoryIdOrderBySkuAsc: 'listByParent probable',
    })
  })

  it('accepts any key parameter when the key of the entity is not known', () => {
    expect(
      kinds(
        'class AuditEntry { int entryNo; }\nclass AuditEntryController { public AuditEntry getAuditEntry(int entryNo) { return null; } }',
        'java',
      ),
    ).toEqual({
      getAuditEntry: 'get probable',
    })
  })

  it('marks as conflicts two declared ways of getting a row by its key', () => {
    expect(
      kinds(
        `${ENTITY}\nclass ProductController { public Product getProduct(Long id) { return null; } public Product findProduct(Long id) { return null; } }`,
        'java',
      ),
    ).toEqual({
      getProduct: 'get conflict',
      findProduct: 'get conflict',
    })
  })

  it('marks as conflicts the signatures that contradict the name', () => {
    expect(
      kinds(
        `${ENTITY}\nclass ProductController { public Product listProducts() { return null; } public List<Product> getProduct(Long id) { return null; } }`,
        'java',
      ),
    ).toEqual({
      listProducts: 'list conflict',
      getProduct: 'get conflict',
    })
  })

  it('only reviews what has no types to check, as Python without hints', () => {
    expect(
      kinds(
        'class ProductController:\n    def get_product(self, product_id): ...\n    def list_products(self) -> list[Product]: ...\n',
        'python',
      ),
    ).toEqual({
      get_product: 'get review',
      list_products: 'list probable',
    })
  })

  it('reads asynchronous operations of C# and TypeScript through their tasks and promises', () => {
    expect(
      kinds(
        'public class ProductController { public Task<Product?> FindByIdAsync(int id) => null; public Task<List<Product>> ListAsync() => null; public Task DeleteAsync(Product product) => null; }',
        'csharp',
      ),
    ).toEqual({
      FindByIdAsync: 'get probable',
      ListAsync: 'list probable',
      DeleteAsync: 'delete probable',
    })
    expect(
      kinds(
        'export class ProductController { async findOne(id: number): Promise<Product | null> { return null } async findAll(): Promise<Product[]> { return [] } }',
        'typescript',
      ),
    ).toEqual({
      findOne: 'get probable',
      findAll: 'list probable',
    })
  })
})
