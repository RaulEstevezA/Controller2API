/**
 * Tests of the splitting of names into words.
 */
import { describe, expect, it } from 'vitest'
import { camel, operationWords, singular, words } from './words.ts'

describe('words', () => {
  it('reads every naming style the five languages use', () => {
    for (const name of ['findByEmail', 'find_by_email', 'FindByEmail', 'FIND_BY_EMAIL', '$findByEmail'])
      expect(words(name)).toEqual(['find', 'by', 'email'])
    expect(words('IProductService')).toEqual(['product', 'service'])
    expect(words('HTTPClient')).toEqual(['http', 'client'])
    expect(words('Item')).toEqual(['item'])
  })

  it('leaves out the Async suffix of operations', () => {
    expect(operationWords('GetByIdAsync')).toEqual(['get', 'by', 'id'])
    expect(operationWords('async')).toEqual(['async'])
  })

  it('writes words back in camelCase and makes plurals singular', () => {
    expect(camel(['category', 'id'])).toBe('categoryId')
    expect(['categories', 'addresses', 'products', 'status', 'boxes', 'analysis'].map(singular)).toEqual([
      'category',
      'address',
      'product',
      'status',
      'box',
      'analysis',
    ])
  })
})
