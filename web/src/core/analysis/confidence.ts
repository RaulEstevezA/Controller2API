/**
 * Confidence of a proposal (personal_web_style patterns/confidence-states.md): exact, probable (shown as
 * "Likely"), review, conflict, or no match. `review` and `conflict` are never applied on their own.
 */
export type Confidence = 'exact' | 'probable' | 'review' | 'conflict' | 'none'
