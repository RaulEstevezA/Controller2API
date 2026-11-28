/**
 * Parts of the workspace, in the order of the flow: the controllers that are read, the endpoints designed on
 * them, then the generated project.
 */

/** The three parts, in order; below 1100px each one is a tab. */
export const WORKSPACE_PARTS = ['controllers', 'endpoints', 'project'] as const

export type WorkspacePart = (typeof WORKSPACE_PARTS)[number]
