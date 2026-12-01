/**
 * The controllers another tool handed over, as the input of the Controllers pane: the code as if it had been
 * pasted, the contract in its section and who sent it (personal_web_style patterns/tool-continuity.md). They are
 * read and validated like any other input.
 */
import { controllersOfHandoff, senderName, takeIncoming, type ControllerHandoff } from '../core/importers/handoff/controllerHandoff.ts'
import { EMPTY_INPUT, type ControllerInput } from './controllerInput.ts'

/** The input of a handoff. */
export function inputFromHandoff(handoff: ControllerHandoff): ControllerInput {
  const { language, text } = controllersOfHandoff(handoff)
  return { ...EMPTY_INPUT, text, language: language ?? 'auto', contract: handoff.contract, receivedFrom: senderName(handoff.from) }
}

let incomingAtStart: ControllerInput | null | undefined

/**
 * The controllers left in sessionStorage by another tool before the page opened. Read once per page, also when
 * React renders twice in development: the handoff is removed as soon as it is read.
 */
export function takeAtStart(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = globalThis.sessionStorage ?? null,
): ControllerInput | null {
  if (incomingAtStart === undefined) {
    const handoff = storage ? takeIncoming(storage) : null
    incomingAtStart = handoff ? inputFromHandoff(handoff) : null
  }
  return incomingAtStart
}

/** Forgets what was taken at start, so each test starts as a new page. */
export function resetTakenAtStart(): void {
  incomingAtStart = undefined
}
