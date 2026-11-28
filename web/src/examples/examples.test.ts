/**
 * The built-in examples read as they should: controllers found, the contract applied, the HTTP declared.
 */
import { describe, expect, it } from 'vitest'
import { readControllers } from '../app/controllerInput.ts'
import { EXAMPLES, exampleOf } from './index.ts'

const read = (id: (typeof EXAMPLES)[number]['id']) => {
  const example = exampleOf(id)
  const result = readControllers({ text: example.text, language: 'auto', contract: example.contract })
  if (result.state !== 'read' || !result.result.ok || !result.analysis) throw new Error(`${id} not read`)
  return { ...result, surface: result.result.surface, analysis: result.analysis }
}

describe('examples', () => {
  it('are detected in their own language', () => {
    for (const example of EXAMPLES) expect(read(example.id).language).toBe(example.language)
  })

  it('the shop: one controller, every operation made sure by the contract', () => {
    const shop = read('shop')
    expect(shop.surface.components.map((component) => component.name)).toEqual(['ProductController'])
    expect(shop.contract).toMatchObject({ state: 'read', matched: 6 })
    const kinds = shop.analysis.components[0].operations.map((operation) => [
      operation.operation.name,
      operation.kind,
      operation.confidence,
    ])
    expect(kinds).toEqual([
      ['create', 'create', 'exact'],
      ['get', 'get', 'exact'],
      ['listByCategoryId', 'listByParent', 'exact'],
      ['update', 'update', 'exact'],
      ['delete', 'delete', 'exact'],
      ['archiveProduct', 'custom', 'exact'],
    ])
    expect(shop.analysis.components[0].resource).toMatchObject({ name: 'Product', key: { fields: ['id'] } })
    expect(shop.analysis.pending).toBe(0)
  })

  it('the library: two controllers, and the operation CRUD2Controller left in review', () => {
    const library = read('library')
    expect(library.surface.components.map((component) => component.name)).toEqual(['BookController', 'LoanController'])
    const loan = library.analysis.components[1].operations.find((operation) => operation.operation.name === 'get_loan')!
    expect(loan.kind).toBe('custom')
  })

  it('the tasks: a hand-written controller that declares some routes', () => {
    const tasks = read('tasks')
    expect(tasks.contract).toEqual({ state: 'empty' })
    expect(tasks.http.TaskController).toEqual({
      base: 'tasks',
      routes: { list: { method: 'GET', path: '', from: 'Get' }, get: { method: 'GET', path: '{id}', from: 'Get' } },
    })
  })
})
