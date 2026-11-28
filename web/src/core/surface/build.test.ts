/**
 * Tests of the controller surface: which types are controllers, and which operations each one offers.
 */
import { describe, expect, it } from 'vitest'
import { readSurface } from '../importers/code/registry.ts'

const surfaceOf = (text: string, language: Parameters<typeof readSurface>[1]) => {
  const read = readSurface([{ text }], language)
  if (!read.ok) throw new Error(read.error.code)
  return read.surface
}

describe('buildSurface', () => {
  it('takes a class named like a controller, with its public methods, and the rest as types', () => {
    const surface = surfaceOf(
      `public record ProductRead(Long id, String name) {}
public class ProductService { public ProductRead get(Long id) { return null; } }
public class ProductController {
    private final ProductService products;
    public ProductController(ProductService products) { this.products = products; }
    public ProductRead get(Long id) { return products.get(id); }
    private void helper() {}
    public static ProductController of() { return null; }
}`,
      'java',
    )
    expect(surface.components.map((component) => [component.name, component.signal])).toEqual([
      ['ProductController', { kind: 'name', suffix: 'Controller' }],
    ])
    expect(surface.components[0].operations.map((operation) => operation.name)).toEqual(['get'])
    expect(surface.types.map((type) => type.name)).toEqual(['ProductRead', 'ProductService'])
  })

  it('takes a controller by the annotation or base class of its framework', () => {
    const java = surfaceOf('@RestController public class Catalog { public String hello() { return ""; } }', 'java')
    expect(java.components[0].signal).toEqual({ kind: 'annotation', annotation: 'RestController' })
    const csharp = surfaceOf('public class Catalog : ControllerBase { public string Hello() => ""; }', 'csharp')
    expect(csharp.components[0].signal).toEqual({ kind: 'framework', base: 'ControllerBase' })
    const python = surfaceOf('class Catalog(viewsets.ModelViewSet):\n    def list(self, request):\n        ...\n', 'python')
    expect(python.components[0].signal).toEqual({ kind: 'framework', base: 'ModelViewSet' })
    const php = surfaceOf('<?php\nclass Catalog extends AbstractController { public function hello(): string { return ""; } }', 'php')
    expect(php.components[0].signal).toEqual({ kind: 'framework', base: 'AbstractController' })
    const typescript = surfaceOf("@Controller('catalog') export class Catalog { hello(): string { return '' } }", 'typescript')
    expect(typescript.components[0].signal).toEqual({ kind: 'annotation', annotation: 'Controller' })
  })

  it('leaves out a class that implements a controller interface read in the same input', () => {
    const surface = surfaceOf(
      `public interface ProductController { String get(Long id); }
public class ProductControllerImpl implements ProductController { public String get(Long id) { return ""; } }`,
      'java',
    )
    expect(surface.components.map((component) => component.name)).toEqual(['ProductController'])
    expect(surface.types).toEqual([])
  })
})
