/**
 * Tests of the HTTP a controller already declares, in the frameworks that declare it in the controller.
 */
import { describe, expect, it } from 'vitest'
import { readSurface } from '../importers/code/registry.ts'
import type { LanguageId } from '../surface/types.ts'
import { hasHttp, httpOf, normalizePath } from './http.ts'

function http(text: string, language: LanguageId) {
  const read = readSurface([{ text }], language)
  if (!read.ok) throw new Error(read.error.code)
  return httpOf(read.surface.components[0], language)
}

describe('httpOf', () => {
  it('reads Spring mappings, with the base path of the controller', () => {
    const found = http(
      `@RestController @RequestMapping("/api/products")
public class ProductController {
  @GetMapping("/{id}") public Product get(@PathVariable Long id) { return null; }
  @PostMapping public Product create(@RequestBody ProductCreate input) { return null; }
  @RequestMapping(value = "/{id}/archive", method = RequestMethod.POST) public void archive(Long id) {}
  public void helper() {}
}`,
      'java',
    )
    expect(found.base).toBe('/api/products')
    expect(found.routes).toEqual({
      get: { method: 'GET', path: '/{id}', from: 'GetMapping' },
      create: { method: 'POST', path: '', from: 'PostMapping' },
      archive: { method: 'POST', path: '/{id}/archive', from: 'RequestMapping' },
    })
  })

  it('reads NestJS, ASP.NET Core and Symfony routes, with their parameters in braces', () => {
    expect(
      http("@Controller('products') export class ProductController { @Get(':id') get(id: number) { return null } }", 'typescript'),
    ).toEqual({
      base: 'products',
      routes: { get: { method: 'GET', path: '{id}', from: 'Get' } },
    })
    expect(
      http(
        '[ApiController] [Route("api/[controller]")] public class ProductController : ControllerBase { [HttpGet("{id:int}")] public Product Get(int id) => null; }',
        'csharp',
      ),
    ).toEqual({ base: 'api/[controller]', routes: { Get: { method: 'GET', path: '{id}', from: 'HttpGet' } } })
    expect(
      http(
        "<?php\n#[Route('/products')]\nclass ProductController extends AbstractController {\n  #[Route('/{id}', methods: ['GET'])]\n  public function show(int $id): Response {}\n}",
        'php',
      ),
    ).toEqual({ base: '/products', routes: { show: { method: 'GET', path: '/{id}', from: 'Route' } } })
  })

  it("reads Python routers and Django REST Framework's view sets", () => {
    expect(
      http(
        'class ProductController:\n    @router.get("/products/{product_id}")\n    def get(self, product_id: int) -> Product: ...\n',
        'python',
      ).routes,
    ).toEqual({
      get: { method: 'GET', path: '/products/{product_id}', from: 'get' },
    })
    const viewSet = http(
      'class ProductViewSet(viewsets.ModelViewSet):\n    def list(self, request): ...\n    def destroy(self, request, pk=None): ...\n',
      'python',
    )
    expect(viewSet.routes).toEqual({
      list: { method: 'GET', path: '', from: 'ModelViewSet' },
      destroy: { method: 'DELETE', path: '{pk}', from: 'ModelViewSet' },
    })
  })

  it('finds no HTTP in a controller of CRUD2Controller', () => {
    const found = http('public class ProductController { public Product get(Long id) { return null; } }', 'java')
    expect(hasHttp(found)).toBe(false)
  })

  it('writes every kind of path parameter in braces', () => {
    expect(normalizePath('/orders/:orderId/lines/<int:line>/{tag:alpha}')).toBe('/orders/{orderId}/lines/{line}/{tag}')
  })
})
