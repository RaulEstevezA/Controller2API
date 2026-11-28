/**
 * Tests of the shapes of return types in the five languages.
 */
import { describe, expect, it } from 'vitest'
import { C_LIKE, Cursor, tokenize } from '../code/lexer.ts'
import { readType } from '../code/typeSyntax.ts'
import { resultShape } from './shape.ts'

/** Reads a type with the widest syntax: generics in `<>` or `[]`, unions and nullable markers. */
function shapeOf(text: string) {
  const generics = text.includes('[') && !text.includes('[]') ? '[]' : '<>'
  const type = readType(new Cursor(tokenize(text, C_LIKE)), {
    generics,
    arraySuffix: true,
    unions: true,
    nullableSuffix: true,
    nullablePrefix: true,
  })
  const result = resultShape(type)
  return [result.shape, result.item?.name ?? null]
}

describe('resultShape', () => {
  it('reads one value and values that may be missing', () => {
    expect(shapeOf('Product')).toEqual(['one', 'Product'])
    expect(shapeOf('Optional<Product>')).toEqual(['optional', 'Product'])
    expect(shapeOf('Product?')).toEqual(['optional', 'Product'])
    expect(shapeOf('?Product')).toEqual(['optional', 'Product'])
    expect(shapeOf('Product | None')).toEqual(['optional', 'Product'])
    expect(shapeOf('Promise<Product | null>')).toEqual(['optional', 'Product'])
    expect(shapeOf('Task<Product?>')).toEqual(['optional', 'Product'])
  })

  it('reads lists and pages, awaited or not', () => {
    expect(shapeOf('List<Product>')).toEqual(['many', 'Product'])
    expect(shapeOf('Product[]')).toEqual(['many', 'Product'])
    expect(shapeOf('list[Product]')).toEqual(['many', 'Product'])
    expect(shapeOf('Task<IReadOnlyList<Product>>')).toEqual(['many', 'Product'])
    expect(shapeOf('array')).toEqual(['many', null])
    expect(shapeOf('Page<ProductRead>')).toEqual(['page', 'ProductRead'])
    expect(shapeOf('Promise<CursorPage<Product>>')).toEqual(['page', 'Product'])
  })

  it('reads nothing, and says nothing about a type the code does not give', () => {
    for (const text of ['void', 'None', 'Task', 'Promise<void>', 'ValueTask']) expect(shapeOf(text)).toEqual(['none', null])
    expect(resultShape(null)).toEqual({ shape: 'one', item: null })
  })
  it('reads a type of the CRUD named like a wrapper as a value inside a promise', () => {
    expect(resultShape({ name: 'Promise', args: [{ name: 'Task', args: [] }] })).toEqual({ shape: 'one', item: { name: 'Task', args: [] } })
    expect(
      resultShape({
        name: 'Promise',
        args: [
          {
            name: '|',
            args: [
              { name: 'Task', args: [] },
              { name: 'null', args: [] },
            ],
          },
        ],
      }),
    ).toEqual({
      shape: 'optional',
      item: { name: 'Task', args: [] },
    })
    expect(resultShape({ name: 'Task', args: [] })).toEqual({ shape: 'none', item: null })
  })
})
