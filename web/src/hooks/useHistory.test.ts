// @vitest-environment jsdom
/**
 * Tests of undo and redo over immutable values.
 */
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useHistory } from './useHistory.ts'

describe('useHistory', () => {
  it('undoes and redoes the changes, and starts over on reset', () => {
    const { result } = renderHook(() => useHistory(0))
    act(() => result.current.push(1))
    act(() => result.current.push(2))
    act(() => result.current.undo())
    expect([result.current.present, result.current.canUndo, result.current.canRedo]).toEqual([1, true, true])
    act(() => result.current.redo())
    expect(result.current.present).toBe(2)
    act(() => result.current.reset(5))
    expect([result.current.present, result.current.canUndo, result.current.canRedo]).toEqual([5, false, false])
  })
})
