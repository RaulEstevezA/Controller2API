/**
 * Writes the project of every verification scenario to verification/.work/<scenario>/: the input's files and the
 * HTTP layer written over them with the same core the web version runs, with the minimal application. Every
 * resource's access is confirmed and every operation in review is decided as proposed, as a user would after
 * reviewing them. Requires Node 22.18 or later (the core's TypeScript files are loaded with type stripping).
 *
 * Usage: node verification/generate.mjs [scenario-id-prefix]
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCENARIOS } from './scenarios.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '..', 'web', 'src')
const { designInputOf, readControllerSources } = await import(join(web, 'app', 'controllerInput.ts'))
const { buildDesign, editEndpoint, editResource, NO_EDITS } = await import(join(web, 'core', 'design', 'design.ts'))
const { checkDesign } = await import(join(web, 'core', 'design', 'validate.ts'))
const { generateHttp } = await import(join(web, 'core', 'generate', 'registry.ts'))
const { normalizeSettings } = await import(join(web, 'core', 'generate', 'settings.ts'))

/** Every file under a folder, by its path relative to it. */
function filesOf(folder) {
  const result = {}
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      if (statSync(path).isDirectory()) walk(path)
      else result[relative(folder, path)] = readFileSync(path, 'utf8')
    }
  }
  walk(folder)
  return result
}

/** The design a user gets after confirming every resource and deciding every operation as proposed. */
function reviewedDesign(input, roles) {
  let edits = NO_EDITS
  for (const resource of buildDesign(input, edits).resources) edits = editResource(edits, resource.controller, { confirmed: true })
  for (const resource of buildDesign(input, edits).resources)
    for (const endpoint of resource.endpoints) if (endpoint.pending) edits = editEndpoint(edits, endpoint.id, { kind: endpoint.kind })
  for (const [id, allowed] of roles) edits = editEndpoint(edits, id, { access: 'roles', roles: allowed })
  return buildDesign(input, edits)
}

/** What the input's own code needs beside the layer: libraries its DTOs use for their rules. */
function addInputNeeds(folder, scenario) {
  const edit = (path, change) => writeFileSync(join(folder, path), change(readFileSync(join(folder, path), 'utf8')))
  if (scenario.framework === 'express')
    edit('package.json', (text) => {
      const json = JSON.parse(text)
      json.dependencies['class-validator'] = '^0.14.2'
      return `${JSON.stringify(json, null, 2)}\n`
    })
  if (scenario.framework === 'express')
    edit('tsconfig.json', (text) => {
      const json = JSON.parse(text)
      json.compilerOptions.experimentalDecorators = true
      return `${JSON.stringify(json, null, 2)}\n`
    })
  if (scenario.framework === 'djangoRest') edit('requirements-dev.txt', (text) => `${text}pydantic>=2.11,<3\n`)
}

const prefix = process.argv[2] ?? ''
const work = join(here, '.work')
let failed = false
for (const scenario of SCENARIOS.filter((item) => item.id.startsWith(prefix))) {
  const project = join(here, 'projects', scenario.input)
  const sources = Object.entries(filesOf(project))
    .filter(([path]) => scenario.include.test(path))
    .map(([name, text]) => ({ name, text }))
  const read = readControllerSources(sources, scenario.language, '')
  const input = designInputOf(read)
  if (!input || read.state !== 'read' || !read.result.ok) {
    console.error(`${scenario.id}: the controllers cannot be read`)
    failed = true
    continue
  }
  const design = reviewedDesign(input, scenario.roles)
  const problems = checkDesign(design)
  const written = generateHttp(design, problems, read.result.surface, null, normalizeSettings(scenario.settings))
  if (!written || written.files.length === 0) {
    console.error(`${scenario.id}: nothing was written`)
    failed = true
    continue
  }
  const folder = join(work, scenario.id)
  rmSync(folder, { recursive: true, force: true })
  cpSync(project, folder, { recursive: true })
  for (const file of written.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true })
    writeFileSync(join(folder, file.path), file.content)
  }
  addInputNeeds(folder, scenario)
  writeFileSync(join(folder, '.framework'), `${scenario.framework}\n`)
  console.log(`${scenario.id}: ${written.files.length} files`)
}
if (failed) process.exit(1)
