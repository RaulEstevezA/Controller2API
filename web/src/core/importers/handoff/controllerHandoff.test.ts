/**
 * Tests of the controllers another tool hands over: what is accepted, that it is read once, and which files become
 * the code to read.
 */
import { describe, expect, it } from 'vitest'
import { controllersOfHandoff, INCOMING_KEY, MAX_HANDOFF_SIZE, readControllerHandoff, takeIncoming } from './controllerHandoff.ts'

const CONTRACT = JSON.stringify({ format: 'controller-contract', version: 1, stack: { language: 'java' }, controllers: [] })

const HANDOFF = {
  format: 'controller-handoff',
  version: 1,
  from: 'crud2controller',
  files: [
    { path: 'src/main/java/app/controllers/ProductRead.java', content: 'package app.controllers;\npublic record ProductRead(Long id) {}' },
    {
      path: 'src/main/java/app/controllers/ProductController.java',
      content: 'package app.controllers;\npublic class ProductController {}\n',
    },
    { path: 'src/test/java/app/controllers/ProductControllerTest.java', content: 'class ProductControllerTest {}' },
    { path: 'CONTROLLERS.md', content: '# Controllers' },
  ],
  contract: CONTRACT,
}

/** A sessionStorage of one value. */
function storage(value: string | null) {
  const items = new Map<string, string>(value === null ? [] : [[INCOMING_KEY, value]])
  return { getItem: (key: string) => items.get(key) ?? null, removeItem: (key: string) => void items.delete(key), items }
}

describe('controllerHandoff', () => {
  it('reads a handoff of CRUD2Controller, and refuses anything else', () => {
    expect(readControllerHandoff(JSON.stringify(HANDOFF))).toMatchObject({ from: 'crud2controller', contract: CONTRACT })
    expect(readControllerHandoff('{')).toBeNull()
    expect(readControllerHandoff(JSON.stringify({ ...HANDOFF, format: 'crud-handoff' }))).toBeNull()
    expect(readControllerHandoff(JSON.stringify({ ...HANDOFF, version: 2 }))).toBeNull()
    expect(readControllerHandoff(JSON.stringify({ ...HANDOFF, from: 'somewhere' }))).toBeNull()
    expect(readControllerHandoff(JSON.stringify({ ...HANDOFF, files: [{ path: 1 }] }))).toBeNull()
    expect(readControllerHandoff(' '.repeat(MAX_HANDOFF_SIZE + 1))).toBeNull()
  })

  it('takes it once: it is removed as soon as it is read', () => {
    const session = storage(JSON.stringify(HANDOFF))
    expect(takeIncoming(session)).not.toBeNull()
    expect(session.items.size).toBe(0)
    expect(takeIncoming(session)).toBeNull()
    expect(takeIncoming(storage('not json'))).toBeNull()
  })

  it('reads the sources in the language of the contract, without tests or notes', () => {
    const { language, text } = controllersOfHandoff(readControllerHandoff(JSON.stringify(HANDOFF))!)
    expect(language).toBe('java')
    expect(text).toBe(
      'package app.controllers;\npublic record ProductRead(Long id) {}\n\npackage app.controllers;\npublic class ProductController {}\n',
    )
  })

  it('leaves the language to be detected when the contract does not name one it reads', () => {
    const handoff = readControllerHandoff(JSON.stringify({ ...HANDOFF, contract: '' }))!
    expect(controllersOfHandoff(handoff).language).toBeNull()
    expect(controllersOfHandoff(handoff).text).toContain('ProductController')
  })
})
