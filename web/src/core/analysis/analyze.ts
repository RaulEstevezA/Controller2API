/**
 * Analysis of a controller surface: for every component, its resource and key and what each operation does.
 * The single entry point of the analysis stage; the controller design starts from its result.
 */
import type { ControllerComponent, ControllerSurface } from '../surface/types.ts'
import { classifyComponent, type OperationAnalysis } from './operations.ts'
import { resourceOf, type ResourceInfo } from './resource.ts'

export interface ComponentAnalysis {
  component: ControllerComponent
  resource: ResourceInfo | null
  operations: OperationAnalysis[]
}

/** What the analysis found, with the count of what waits for the user. */
export interface SurfaceAnalysis {
  components: ComponentAnalysis[]
  /** Proposals in review or in conflict: the resource, the key and the operations of every component */
  pending: number
}

const waits = (confidence: string) => confidence === 'review' || confidence === 'conflict'

/** Proposals in review or in conflict: the resource, the key and the operations of every component. */
export function countPending(components: ComponentAnalysis[]): number {
  let pending = 0
  for (const { resource, operations } of components) {
    if (resource && waits(resource.confidence)) pending++
    if (resource?.key && waits(resource.key.confidence)) pending++
    pending += operations.filter((operation) => waits(operation.confidence)).length
  }
  return pending
}

/** Analyses every component of a surface. */
export function analyzeSurface(surface: ControllerSurface): SurfaceAnalysis {
  const typeNames = surface.types.map((type) => type.name)
  const components = surface.components.map((component): ComponentAnalysis => {
    const resource = resourceOf(component, surface.types)
    return { component, resource, operations: classifyComponent(component, resource, typeNames) }
  })
  return { components, pending: countPending(components) }
}
