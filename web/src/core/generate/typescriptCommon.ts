/**
 * What the TypeScript writers (Express, NestJS) share: where the layer goes, how it imports the names of the
 * input from their files, the TypeScript literal of a sample, and how a value of the request is read in its kind.
 */
import type { HttpPlan, PlanEndpoint, PlanResource, PlanValue } from './plan.ts'
import { sampleOf } from './text.ts'

/** The file a name of the input is imported from when neither the code nor the contract says it. */
export const TS_INPUT_FILE = 'src/controllers.ts'

/** The file of a name: the code's or the contract's (`src/tasks/task.controller.ts`), else the input's file. */
export function fileOf(plan: HttpPlan, name: string): string {
  const module = plan.locations[name]?.file || plan.modules[name]
  if (!module) return TS_INPUT_FILE
  return /\.(ts|mts|cts|js)$/.test(module) ? module : `${module}.ts`
}

/** Whether neither the code nor the contract says where a name lives. */
export const guessedFile = (plan: HttpPlan, name: string) => !(plan.locations[name]?.file || plan.modules[name])

/** The folder of the layer: `http/` next to the controllers' folder (`src/tasks/` → `src/http/`), else `src/http`. */
export function layerFolder(plan: HttpPlan): string {
  const folders = plan.resources.map((resource) => fileOf(plan, resource.controller).split('/').slice(0, -1))
  const common: string[] = []
  for (let index = 0; index < Math.min(...folders.map((folder) => folder.length)); index++) {
    const part = folders[0][index]
    if (folders.every((folder) => folder[index] === part)) common.push(part)
    else break
  }
  if (common.length > 1) common.pop()
  return [...(common.length > 0 ? common : ['src']), 'http'].join('/')
}

/** The import specifier of a file from another, without its extension: `../controllers`. */
export function relativeImport(from: string, to: string): string {
  const source = from.split('/').slice(0, -1)
  const target = to.replace(/\.(ts|mts|cts|js)$/, '').split('/')
  let shared = 0
  while (shared < source.length && shared < target.length - 1 && source[shared] === target[shared]) shared++
  const up = source.length - shared
  const path = [...Array(up).fill('..'), ...target.slice(shared)].join('/')
  return up === 0 ? `./${path}` : path
}

/** `import { A, B } from '…'` lines for names of the input, by file, with a TODO for the guessed ones. */
export function inputImports(plan: HttpPlan, from: string, names: Iterable<string>, typeOnly: ReadonlySet<string> = new Set()): string[] {
  const byFile = new Map<string, Set<string>>()
  const unsure: string[] = []
  for (const name of new Set(names)) {
    const file = fileOf(plan, name)
    if (!byFile.has(file)) byFile.set(file, new Set())
    byFile.get(file)!.add(name)
    if (guessedFile(plan, name)) unsure.push(name)
  }
  const result: string[] = []
  if (unsure.length > 0)
    result.push(
      `// TODO: the input does not say where ${unsure.join(', ')} ${unsure.length === 1 ? 'lives' : 'live'}: imported from ${TS_INPUT_FILE}; change it if not.`,
    )
  for (const [file, found] of [...byFile.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const specifiers = [...found].sort().map((name) => (typeOnly.has(name) ? `type ${name}` : name))
    result.push(`import { ${specifiers.join(', ')} } from '${relativeImport(from, file)}'`)
  }
  return result
}

/** A TypeScript literal of a JSON value. */
export function tsValue(value: unknown): string {
  if (value === undefined || value === null) return 'null'
  if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (Array.isArray(value)) return `[${value.map(tsValue).join(', ')}]`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    return entries.length === 0
      ? '{}'
      : `{ ${entries.map(([key, item]) => `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : tsValue(key)}: ${tsValue(item)}`).join(', ')} }`
  }
  return String(value)
}

/** What a fake controller returns for an endpoint: a sample of its answer. */
export function fakeAnswer(endpoint: PlanEndpoint, plan: HttpPlan): string {
  if (!endpoint.response) return 'undefined'
  if (endpoint.response.many) return '[]'
  const type = plan.types.find((item) => item.name === endpoint.response!.type)
  if (type) return tsValue(Object.fromEntries(type.fields.map((field) => [field.name, sampleOf(field.kind)])))
  return endpoint.response.kind && endpoint.response.kind !== 'object' ? tsValue(sampleOf(endpoint.response.kind)) : '{}'
}

/** The type of argument `index` of a controller's method, without importing it: `Parameters<C['m']>[0]`. */
export const argumentType = (resource: PlanResource, endpoint: PlanEndpoint, index: number) =>
  `Parameters<${resource.controller}['${endpoint.operation}']>[${index}]`

/** The routes' path syntax: `{id}` → `:id`. */
export const colonPath = (path: string) => path.replace(/\{([^}]+)\}/g, ':$1')

/** The kinds a value of the path or the query is read as, from its text. */
export const readsAsNumber = (value: PlanValue) => value.kind === 'integer' || value.kind === 'number' || value.kind === 'decimal'

/** The versions the generated TypeScript projects use. */
export const TS_VERSIONS = {
  typescript: '^6.0.3',
  node: '^24.10.0',
  vitest: '^4.1.0',
  supertest: '^7.1.0',
  typesSupertest: '^6.0.3',
  jose: '^6.1.0',
  tsx: '^4.20.0',
}
