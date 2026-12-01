/**
 * Tests of the API design over the built-in examples: the routes proposed for each kind, the access that waits
 * for confirmation, the routes a controller declares, the user's edits and the checks.
 */
import { describe, expect, it } from 'vitest'
import { designInputOf, readControllers } from '../../app/controllerInput.ts'
import { exampleOf, type ExampleId } from '../../examples/index.ts'
import { buildDesign, editEndpoint, editResource, NO_EDITS, type DesignEdits } from './design.ts'
import { checkDesign } from './validate.ts'

function design(id: ExampleId, edits: DesignEdits = NO_EDITS) {
  const example = exampleOf(id)
  const read = readControllers({ text: example.text, language: 'auto', contract: example.contract })
  const input = designInputOf(read)
  if (!input) throw new Error(`${id} not read`)
  return buildDesign(input, edits)
}

const routes = (id: ExampleId, edits?: DesignEdits) =>
  design(id, edits).resources.flatMap((resource) =>
    resource.endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path} ${endpoint.status} ${endpoint.name}`),
  )

describe('buildDesign', () => {
  it('gives each kind its usual route, in a resource named after the controller', () => {
    expect(routes('shop')).toEqual([
      'POST /products 201 createProduct',
      'GET /products/{id} 200 getProduct',
      'GET /categories/{categoryId}/products 200 listProductsByCategoryId',
      'PUT /products/{id} 200 updateProduct',
      'DELETE /products/{id} 204 deleteProduct',
      'POST /products/{id}/archive 204 archiveProduct',
    ])
  })

  it('takes the body, the key and the other values from the parameters of each method', () => {
    const [shop] = design('shop').resources
    const update = shop.endpoints.find((endpoint) => endpoint.kind === 'update')!
    expect(update.parameters).toEqual([
      { name: 'id', in: 'path', type: 'Long', optional: false },
      { name: 'price', in: 'body', type: 'BigDecimal', optional: false },
    ])
    const create = shop.endpoints.find((endpoint) => endpoint.kind === 'create')!
    expect(create.body).toBe('ProductCreate')
    expect(create.errors).toEqual([])
  })

  it('keeps a version out of the key, and in the query beside a body', () => {
    const text = [
      'package app;',
      '',
      'public record ProductUpdate(String name) {}',
      'public record ProductRead(long id, String name) {}',
      '',
      'public class ProductController {',
      '    public ProductRead update(long id, ProductUpdate changes, int version) { return null; }',
      '    public void delete(long id, int version) {}',
      '}',
    ].join('\n')
    const input = designInputOf(readControllers({ text, language: 'java', contract: '' }))!
    const endpoints = buildDesign(input, NO_EDITS).resources[0].endpoints
    expect(endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual(['PUT /products/{id}', 'DELETE /products/{id}'])
    expect(endpoints.map((endpoint) => endpoint.parameters.find((parameter) => parameter.name === 'version')?.in)).toEqual([
      'query',
      'query',
    ])
  })

  it('answers the errors a hand-written method declares, by their names', () => {
    const text = [
      'package app;',
      '',
      'public record ProductCreate(String sku) {}',
      'public record ProductRead(long id, String sku) {}',
      'public class DuplicateSkuException extends RuntimeException {}',
      '',
      'public class ProductController {',
      '    public ProductRead create(ProductCreate input) throws DuplicateSkuException { return null; }',
      '}',
    ].join('\n')
    const input = designInputOf(readControllers({ text, language: 'java', contract: '' }))!
    expect(buildDesign(input, NO_EDITS).resources[0].endpoints[0].errors).toEqual(['conflict'])
  })

  it('puts every part of a composite key in the path', () => {
    const text = [
      'package app;',
      '',
      'public record OrderLineUpdate(int quantity) {}',
      'public record OrderLineRead(long orderId, int line, int quantity) {}',
      '',
      'public class OrderLineController {',
      '    public OrderLineRead get(long orderId, int line) { return null; }',
      '    public OrderLineRead update(long orderId, int line, OrderLineUpdate changes) { return null; }',
      '    public void delete(long orderId, int line) {}',
      '}',
    ].join('\n')
    const input = designInputOf(readControllers({ text, language: 'java', contract: '' }))!
    expect(buildDesign(input, NO_EDITS).resources[0].endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual([
      'GET /order-lines/{orderId}/{line}',
      'PUT /order-lines/{orderId}/{line}',
      'DELETE /order-lines/{orderId}/{line}',
    ])
  })

  it('exposes nothing until the access of the resource is confirmed, and actions until they are confirmed', () => {
    const before = design('shop')
    expect(before.pending).toBe(2)
    expect(before.resources[0].access).toMatchObject({
      available: ['read', 'create', 'update', 'delete'],
      confirmed: false,
    })
    expect(before.resources[0].endpoints.every((endpoint) => !endpoint.exposed)).toBe(true)
    const confirmed = editResource(NO_EDITS, 'ProductController', { confirmed: true, allowed: { delete: false } })
    const after = design('shop', confirmed)
    expect(after.resources[0].endpoints.filter((endpoint) => endpoint.exposed).map((endpoint) => endpoint.kind)).toEqual([
      'create',
      'get',
      'listByParent',
      'update',
    ])
    const action = editEndpoint(confirmed, 'ProductController.archiveProduct', { kind: 'custom' })
    expect(design('shop', action).pending).toBe(0)
    expect(design('shop', action).resources[0].endpoints.at(-1)!.exposed).toBe(true)
  })

  it('keeps the routes a controller declares and proposes the others under its base', () => {
    expect(routes('tasks')).toEqual([
      'GET /tasks 200 listTasks',
      'GET /tasks/{id} 200 getTask',
      'POST /tasks 201 createTask',
      'DELETE /tasks/{id} 204 deleteTask',
      'POST /tasks/{id}/complete 200 complete',
    ])
    const [tasks] = design('tasks').resources
    expect(tasks.baseDeclared).toBe(true)
    expect(tasks.endpoints.filter((endpoint) => endpoint.declared).map((endpoint) => endpoint.operation)).toEqual(['list', 'get'])
  })

  it('waits for the user on an operation whose kind is in review, until it is decided', () => {
    const loan = design('library').resources[1]
    const getLoan = loan.endpoints.find((endpoint) => endpoint.operation === 'get_loan')!
    expect(getLoan.pending).toBe(true)
    const decided = design('library', editEndpoint(NO_EDITS, 'LoanController.get_loan', { kind: 'get' })).resources[1]
    expect(decided.endpoints.find((endpoint) => endpoint.operation === 'get_loan')).toMatchObject({
      pending: false,
      method: 'GET',
      path: '/loans/{loan_id}',
      edited: ['kind'],
    })
  })

  it("applies the user's changes to an endpoint and the base of a resource", () => {
    let edits = editResource(NO_EDITS, 'ProductController', { base: '/api/products', confirmed: true })
    edits = editEndpoint(edits, 'ProductController.update', { method: 'PATCH', access: 'roles', roles: ['admin'] })
    const update = design('shop', edits).resources[0].endpoints.find((endpoint) => endpoint.kind === 'update')!
    expect(update).toMatchObject({
      method: 'PATCH',
      path: '/api/products/{id}',
      access: 'roles',
      roles: ['admin'],
      edited: ['method', 'access', 'roles'],
    })
    expect(editEndpoint(edits, 'ProductController.update', { method: undefined }).endpoints['ProductController.update']).toEqual({
      access: 'roles',
      roles: ['admin'],
    })
  })
})

describe('checkDesign', () => {
  it('finds routes that clash, paths that do not name their parameters, and what security cannot decide', () => {
    let edits = editResource(NO_EDITS, 'ProductController', { confirmed: true })
    edits = editEndpoint(edits, 'ProductController.delete', { method: 'GET' })
    edits = editEndpoint(edits, 'ProductController.update', { path: '/products/{productId}' })
    const problems = checkDesign(design('shop', edits))
    expect(problems.map((problem) => [problem.severity, problem.code, problem.endpoint ?? problem.controller])).toEqual([
      ['error', 'unknownPathParameter', 'ProductController.update'],
      ['error', 'missingPathParameter', 'ProductController.update'],
      ['error', 'duplicateRoute', 'ProductController.delete'],
      ['warning', 'ownership', 'ProductController'],
    ])
  })
})
