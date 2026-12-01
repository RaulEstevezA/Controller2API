/**
 * Tests of the HTTP layer over the shop example: the plan every framework shares, the Spring Boot files (that
 * they delegate to the controller, guard who calls, and leave as TODO what cannot be known) and the OpenAPI
 * contract, checked against the official OpenAPI 3.1 schema. The generated projects themselves are built and
 * tested with Maven by the verification (phase 5).
 */
import { Validator } from '@seriousme/openapi-schema-validator'
import { describe, expect, it } from 'vitest'
import { designInputOf, readControllers } from '../../app/controllerInput.ts'
import { exampleOf, type ExampleId } from '../../examples/index.ts'
import { buildDesign, editEndpoint, editResource, NO_EDITS, type DesignEdits } from '../design/design.ts'
import { checkDesign } from '../design/validate.ts'
import { buildOpenApi } from '../openapi/build.ts'
import { planHttp } from './plan.ts'
import { generateHttp, isWritten } from './registry.ts'
import { normalizeSettings, type FrameworkId, type GenerationSettings } from './settings.ts'

/** The shop with its access confirmed, its action decided and the delete for admins only. */
const SHOP_EDITS: DesignEdits = (() => {
  let edits = editResource(NO_EDITS, 'ProductController', { confirmed: true })
  edits = editEndpoint(edits, 'ProductController.archiveProduct', { kind: 'custom' })
  return editEndpoint(edits, 'ProductController.delete', { access: 'roles', roles: ['admin'] })
})()

function inputOf(id: ExampleId, edits: DesignEdits) {
  const example = exampleOf(id)
  const read = readControllers({ text: example.text, language: 'auto', contract: example.contract })
  const input = designInputOf(read)
  if (!input || read.state !== 'read' || !read.result.ok) throw new Error(`${id} not read`)
  const design = buildDesign(input, edits)
  return { design, problems: checkDesign(design), surface: read.result.surface, contract: input.contract }
}

function shop(settings: Partial<GenerationSettings> = {}) {
  const { design, problems, surface, contract } = inputOf('shop', SHOP_EDITS)
  const project = generateHttp(design, problems, surface, contract, normalizeSettings(settings))
  if (!project) throw new Error('Spring Boot has no writer')
  const file = (end: string) => project.files.find((item) => item.path.endsWith(end))?.content ?? ''
  return { ...project, file, paths: project.files.map((item) => item.path) }
}

describe('planHttp', () => {
  it('writes only the exposed endpoints, with what they take and who may call them', () => {
    const { plan } = shop({ auth: 'jwt' })
    const [products] = plan.resources
    expect(products.endpoints.map((endpoint) => `${endpoint.method} ${endpoint.fullPath} ${endpoint.access}`)).toEqual([
      'POST /products authenticated',
      'GET /products/{id} authenticated',
      'GET /categories/{categoryId}/products authenticated',
      'PUT /products/{id} authenticated',
      'DELETE /products/{id} roles',
      'POST /products/{id}/archive authenticated',
    ])
    const update = products.endpoints.find((endpoint) => endpoint.method === 'PUT')!
    expect(update.body).toEqual({ fields: [{ name: 'price', type: 'BigDecimal', kind: 'decimal', optional: false }] })
    expect(products.dependencies).toEqual([{ name: 'productService', type: 'ProductService' }])
    expect(plan.types.map((type) => type.name)).toEqual(['ProductCreate', 'ProductRead'])
  })

  it('writes nothing of a resource whose access is not confirmed', () => {
    const { design, problems, surface, contract } = inputOf('shop', NO_EDITS)
    expect(planHttp(design, problems, surface, contract, normalizeSettings({})).resources).toEqual([])
  })

  it('makes everything public without authentication, and roles need a JWT', () => {
    expect(shop({ auth: 'none' }).plan.resources[0].endpoints.every((endpoint) => endpoint.access === 'public')).toBe(true)
    const withKey = shop({ auth: 'apiKey' }).plan.resources[0].endpoints.find((endpoint) => endpoint.method === 'DELETE')!
    expect(withKey).toMatchObject({ access: 'authenticated', roles: [] })
  })

  it('leaves out an error whose place the input does not say, so the code still builds', () => {
    const { plan } = shop()
    expect(plan.errors.map((error) => error.name)).toEqual(['NotFoundException'])
    expect(plan.unplacedErrors.map((error) => error.name)).toEqual(['ProductNotFoundException'])
  })
})

describe('Spring Boot', () => {
  it('writes the HTTP layer only, for an application that exists', () => {
    expect(shop().paths).toEqual([
      'src/main/java/com/example/shop/controller/ProductEndpoints.java',
      'src/main/java/com/example/shop/controller/ApiErrors.java',
      'src/main/java/com/example/shop/controller/ApiErrorPage.java',
      'src/main/java/com/example/shop/controller/HttpGuardFilter.java',
      'src/main/java/com/example/shop/controller/ApiKeyFilter.java',
      'src/main/java/com/example/shop/controller/SecurityConfig.java',
      'src/main/java/com/example/shop/controller/ControllerBeans.java',
      'src/test/java/com/example/shop/controller/ProductEndpointsTest.java',
      'openapi.json',
      'HTTP-LAYER.md',
    ])
  })

  it('adds the minimal application when there is none, with no secret in it', () => {
    const project = shop({ hasApp: false, auth: 'jwt' })
    expect(project.paths).toEqual(
      expect.arrayContaining(['pom.xml', 'src/main/java/com/example/shop/controller/Application.java', '.env.example']),
    )
    expect(project.paths).not.toContain('src/main/java/com/example/shop/controller/ApiKeyFilter.java')
    expect(project.file('.env.example')).toMatch(/^JWT_SECRET=$/m)
    expect(project.file('application.properties')).toContain('app.jwt.secret=${JWT_SECRET:}')
  })

  it('calls the controller from each endpoint, with its status and who may call it', () => {
    const code = shop({ auth: 'jwt' }).file('ProductEndpoints.java')
    expect(code).toContain('@PostMapping("/products")\n    @ResponseStatus(HttpStatus.CREATED)')
    expect(code).toContain('@PreAuthorize("hasAnyRole(\'admin\')")\n    public void deleteProduct(@PathVariable("id") Long id)')
    expect(code).toContain('return productController.update(id, body.price());')
    expect(code).toContain('public record UpdateProductBody(BigDecimal price)')
    expect(code.match(/TODO\(security\)/g)).toHaveLength(4)
  })

  it('answers the domain errors it can import and leaves the others as TODO', () => {
    const project = shop()
    const errors = project.file('ApiErrors.java')
    expect(errors).toContain('@ExceptionHandler(NotFoundException.class)')
    expect(errors).toContain('// TODO: the controllers throw ProductNotFoundException')
    expect(errors).not.toMatch(/^\s*@ExceptionHandler\(ProductNotFoundException/m)
    expect(project.file('HTTP-LAYER.md')).toContain('errors without a place')
  })

  it('tests each endpoint over a fake controller, with the security cases', () => {
    const tests = shop({ auth: 'jwt' }).file('ProductEndpointsTest.java')
    expect(tests).toContain('@MockitoBean\n    private ProductController productController;')
    expect(tests).toContain('void getProductAnswers404OnNotFoundException()')
    expect(tests).toContain('void deleteProductNeedsItsRole()')
    expect(tests).toContain('void createProductRejectsAnExpiredToken()')
    expect(tests).toContain('void updateProductRejectsATooLargeBody()')
    expect(tests).toContain('void createProductRejectsAnUnknownField()')
  })
})

describe('every framework', () => {
  const confirmAll = (id: ExampleId) => {
    const { design: first } = inputOf(id, NO_EDITS)
    let edits = NO_EDITS
    for (const resource of first.resources) edits = editResource(edits, resource.controller, { confirmed: true })
    for (const resource of inputOf(id, edits).design.resources)
      for (const endpoint of resource.endpoints) if (endpoint.pending) edits = editEndpoint(edits, endpoint.id, { kind: endpoint.kind })
    return inputOf(id, edits)
  }

  it('writes the layer, its tests, the notes and the contract in each framework of the language', () => {
    const cases: [ExampleId, FrameworkId[]][] = [
      ['shop', ['springBoot']],
      ['library', ['fastapi', 'djangoRest']],
      ['tasks', ['nestjs', 'express']],
    ]
    for (const [id, frameworks] of cases)
      for (const framework of frameworks) {
        expect(isWritten(framework)).toBe(true)
        const { design, problems, surface, contract } = confirmAll(id)
        const project = generateHttp(design, problems, surface, contract, normalizeSettings({ framework, hasApp: false }))!
        const paths = project.files.map((file) => file.path)
        expect(project.plan.framework).toBe(framework)
        expect(paths).toEqual(expect.arrayContaining(['openapi.json', 'HTTP-LAYER.md']))
        expect(
          paths.some((path) => /test/i.test(path)),
          `${framework} has tests`,
        ).toBe(true)
        // No secret is written: the environment gives them
        expect(project.files.find((file) => file.path === '.env.example')?.content ?? '').not.toMatch(/(API_KEYS|JWT_SECRET)=\S/)
      }
  })

  it('writes nothing for the routes a NestJS controller already serves', () => {
    const { design, problems, surface, contract } = confirmAll('tasks')
    const project = generateHttp(design, problems, surface, contract, normalizeSettings({ framework: 'nestjs' }))!
    const endpoints = project.files.find((file) => file.path.endsWith('task.endpoints.ts'))!.content
    expect(endpoints).not.toContain("@Get('/tasks')")
    expect(endpoints).toContain("@Post('/tasks')")
    expect(project.files.find((file) => file.path === 'HTTP-LAYER.md')!.content).toContain("Served by the controllers' own HTTP")
  })
})

describe('buildOpenApi', () => {
  it('writes a valid OpenAPI 3.1 contract for every authentication and validation', async () => {
    for (const auth of ['none', 'apiKey', 'jwt'] as const)
      for (const validation of ['http', 'rules', 'none'] as const) {
        const document = buildOpenApi(shop({ auth, validation }).plan, 'Product API')
        const result = await new Validator().validate(document)
        expect(result.errors ?? [], `${auth} ${validation}`).toEqual([])
      }
  })

  it('describes exactly what is exposed: errors, credentials and closed bodies', () => {
    const document = buildOpenApi(shop({ auth: 'jwt' }).plan, 'Product API') as Record<string, any>
    expect(Object.keys(document.paths)).toEqual([
      '/products',
      '/products/{id}',
      '/categories/{categoryId}/products',
      '/products/{id}/archive',
    ])
    const remove = document.paths['/products/{id}'].delete
    expect(Object.keys(remove.responses)).toEqual(['204', '400', '401', '403', '404'])
    expect(remove.security).toEqual([{ bearer: [] }])
    expect(document.components.schemas.ProductCreate).toMatchObject({ additionalProperties: false })
    expect(document.paths['/products/{id}'].put.requestBody.content['application/json'].schema).toMatchObject({
      properties: { price: { type: 'number' } },
      required: ['price'],
    })
  })
})
