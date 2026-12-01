/**
 * Writes the projects of the whole chain to verification/.work/chain-<framework>/: a CRUD DB2CRUD generated (its
 * shared outputs), the controllers CRUD2Controller writes over it with its contract (its core, read from the sibling
 * repository), and the HTTP layer Controller2API writes over those, with the minimal application (decision 26). The
 * sibling repositories are only read.
 *
 * The CRUD's tests and the controllers' tests are left out: they may need a database, and they are DB2CRUD's and
 * CRUD2Controller's to verify. What runs is the HTTP layer's tests, over the real controllers' code.
 *
 * Where the layer writes a file the CRUD already has (its manifest of dependencies, its .gitignore), the two are
 * merged as HTTP-LAYER.md asks the user to, and the file is listed: those clashes are what a user meets.
 *
 * Usage: node verification/chain.mjs [scenario-id-prefix]
 * DB2CRUD and CRUD2Controller are read from ../DB2CRUD and ../CRUD2Controller, or DB2CRUD_DIR and CRUD2CONTROLLER_DIR.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repositories = join(here, '..', '..')
const db2crud = process.env.DB2CRUD_DIR ?? join(repositories, 'DB2CRUD')
const crud2controller = process.env.CRUD2CONTROLLER_DIR ?? join(repositories, 'CRUD2Controller')

/** One scenario per framework: the CRUD, and the container CRUD2Controller writes its controllers for. */
export const CHAINS = [
  {
    framework: 'springBoot',
    language: 'java',
    // Without Patch<T> in its updates, which the layer does not read yet (decision 33)
    db2crud: 'jpa-sqlite-repositories-only',
    container: 'none',
  },
  { framework: 'fastapi', language: 'python', db2crud: 'sqlalchemy-sqlite-defaults', container: 'none' },
  { framework: 'djangoRest', language: 'python', db2crud: 'sqlalchemy-sqlite-defaults', container: 'none' },
  { framework: 'express', language: 'typescript', db2crud: 'typeorm-sqlite-defaults', container: 'none' },
  { framework: 'nestjs', language: 'typescript', db2crud: 'typeorm-postgresql-class-dtos', container: 'nestjs' },
  { framework: 'aspnetCore', language: 'csharp', db2crud: 'efcore-sqlite-repositories-only', container: 'aspnet' },
  {
    framework: 'laravel',
    language: 'php',
    db2crud: 'eloquent-mariadb-caller-class-dtos-full',
    container: 'laravel',
    // Its body is an Eloquent model, whose fields only its docblock declares: not read yet (decision 31)
    leaveOut: ['ProductTagController'],
  },
  { framework: 'symfony', language: 'php', db2crud: 'doctrine-sqlite-repositories-only', container: 'symfony' },
].map((chain) => ({ ...chain, id: `chain-${chain.framework}` }))

/** The layer's settings in the chain: the strictest ones, without an application (who comes by the chain has none). */
const SETTINGS = { auth: 'jwt', validation: 'rules', hasApp: false }

const SOURCES = { java: /\.java$/, python: /\.py$/, typescript: /\.ts$/, csharp: /\.cs$/, php: /\.php$/ }

/** A test of the CRUD or of the controllers: left out of the chain. */
const isTest = (path) => /(^|\/)(src\/test|tests?|Tests?)\//.test(path) || /\.Tests?\//.test(path)

const c2cCore = join(crud2controller, 'web', 'src', 'core')
const crud = {
  ...(await import(join(c2cCore, 'importers', 'code', 'registry.ts'))),
  ...(await import(join(c2cCore, 'analysis', 'analyze.ts'))),
  ...(await import(join(c2cCore, 'design', 'design.ts'))),
  ...(await import(join(c2cCore, 'generators', 'registry.ts'))),
}
const web = join(here, '..', 'web', 'src')
const { designInputOf, readControllerSources } = await import(join(web, 'app', 'controllerInput.ts'))
const { buildDesign, editEndpoint, editResource, NO_EDITS } = await import(join(web, 'core', 'design', 'design.ts'))
const { checkDesign } = await import(join(web, 'core', 'design', 'validate.ts'))
const { generateHttp } = await import(join(web, 'core', 'generate', 'registry.ts'))
const { normalizeSettings } = await import(join(web, 'core', 'generate', 'settings.ts'))

/** The CRUD's files and the controllers CRUD2Controller writes over it, as one project. */
function controllersOver(chain) {
  const path = join(db2crud, 'shared', 'test-cases', 'outputs', `${chain.db2crud}.json`)
  if (!existsSync(path)) throw new Error(`${chain.id}: DB2CRUD's output ${path} is not there (set DB2CRUD_DIR)`)
  const files = JSON.parse(readFileSync(path, 'utf8')).files
  const sources = Object.entries(files)
    .filter(([name]) => SOURCES[chain.language].test(name) && !isTest(name))
    .map(([name, text]) => ({ name, text }))
  const read = crud.readSurface(sources, chain.language)
  if (!read.ok) throw new Error(`${chain.id}: CRUD2Controller cannot read the CRUD`)
  const project = crud.generateProject({
    surface: read.surface,
    design: crud.buildDesign(crud.analyzeSurface(read.surface), crud.NO_EDITS),
    objects: null,
    mapper: null,
    settings: { container: chain.container, response: 'dto' },
  })
  const all = { ...files }
  for (const file of project.files) all[file.path] = file.content
  return Object.fromEntries(Object.entries(all).filter(([name]) => !isTest(name)))
}

/** The design a user gets after confirming every resource (but the ones left out) and deciding every operation as proposed. */
function reviewedDesign(input, leaveOut = []) {
  let edits = NO_EDITS
  for (const resource of buildDesign(input, edits).resources)
    if (!leaveOut.includes(resource.controller)) edits = editResource(edits, resource.controller, { confirmed: true })
  for (const resource of buildDesign(input, edits).resources)
    for (const endpoint of resource.endpoints) if (endpoint.pending) edits = editEndpoint(edits, endpoint.id, { kind: endpoint.kind })
  return buildDesign(input, edits)
}

const unique = (items) => [...new Set(items)]

/** Two text files as one: the lines of the first, then the new ones of the second. */
const joinLines = (mine, theirs) =>
  `${unique([...mine.trimEnd().split('\n'), ...theirs.trimEnd().split('\n')].filter((line, index, all) => line !== '' || all[index - 1] !== '')).join('\n')}\n`

/** The dependency blocks of a pom.xml (`<dependency>…</dependency>`) by their artifactId. */
const pomDependencies = (pom) => [...pom.matchAll(/<dependency>[\s\S]*?<\/dependency>/g)].map((match) => match[0])
const artifactOf = (block) => /<artifactId>([^<]+)<\/artifactId>/.exec(block)?.[1]

/**
 * A file of the CRUD's that the layer writes too, merged as its user would: the dependencies of both, the
 * layer's settings where they meet. Returns null when there is no way to merge them.
 */
function merge(path, mine, theirs) {
  const name = path.split('/').pop()
  if (/^requirements.*\.txt$/.test(name) || name === '.gitignore' || name === '.env.example') return joinLines(mine, theirs)
  if (name === 'package.json' || name === 'composer.json') {
    const a = JSON.parse(mine)
    const b = JSON.parse(theirs)
    const result = { ...a, ...b }
    // The layer's module system wins: NestJS builds CommonJS, whatever the CRUD's package says
    if (name === 'package.json' && !('type' in b)) delete result.type
    for (const key of ['dependencies', 'devDependencies', 'require', 'require-dev']) if (a[key] || b[key]) result[key] = { ...a[key], ...b[key] }
    // The database's driver is the CRUD's to need: the layer's tests never open the database, and the image has none
    if (result.require) for (const key of Object.keys(result.require)) if (/^ext-pdo_(mysql|pgsql)$/.test(key)) delete result.require[key]
    for (const key of ['autoload', 'autoload-dev'])
      if (a[key] || b[key]) result[key] = { ...a[key], ...b[key], 'psr-4': { ...a[key]?.['psr-4'], ...b[key]?.['psr-4'] } }
    return `${JSON.stringify(result, null, name === 'composer.json' ? 4 : 2)}\n`
  }
  if (name.startsWith('tsconfig') && name.endsWith('.json')) {
    const a = JSON.parse(mine)
    const b = JSON.parse(theirs)
    const options = { ...a.compilerOptions, ...b.compilerOptions }
    // What the CRUD's code needs to compile (TypeORM's decorators) stays on
    for (const [key, value] of Object.entries(a.compilerOptions ?? {})) if (value === true) options[key] = true
    return `${JSON.stringify({ ...a, ...b, compilerOptions: options, include: unique([...(a.include ?? []), ...(b.include ?? [])]) }, null, 2)}\n`
  }
  if (name === 'pom.xml') {
    const have = new Set(pomDependencies(theirs).map(artifactOf))
    const missing = pomDependencies(mine).filter((block) => !have.has(artifactOf(block)) && !/<scope>test<\/scope>/.test(block))
    return theirs.replace(/(<dependencies>)/, `$1\n        ${missing.join('\n        ')}`)
  }
  if (name.endsWith('.csproj')) {
    const references = [...mine.matchAll(/<PackageReference [^>]*\/>/g)].map((match) => match[0])
    const missing = references.filter((reference) => !theirs.includes(/Include="([^"]+)"/.exec(reference)[0]))
    if (missing.length === 0) return theirs
    return theirs.replace(/\n<\/Project>/, `\n  <ItemGroup>\n    ${missing.join('\n    ')}\n  </ItemGroup>\n\n</Project>`)
  }
  return null
}

const prefix = process.argv[2] ?? ''
const work = join(here, '.work')
let failed = false
for (const chain of CHAINS.filter((item) => item.id.startsWith(prefix))) {
  const project = controllersOver(chain)
  const sources = Object.entries(project)
    .filter(([name]) => SOURCES[chain.language].test(name))
    .map(([name, text]) => ({ name, text }))
  const read = readControllerSources(sources, chain.language, project['controller-contract.json'] ?? '')
  const input = designInputOf(read)
  if (!input || read.state !== 'read' || !read.result.ok) {
    console.error(`${chain.id}: Controller2API cannot read the controllers`)
    failed = true
    continue
  }
  const design = reviewedDesign(input, chain.leaveOut)
  const written = generateHttp(design, checkDesign(design), read.result.surface, input.contract, normalizeSettings({ ...SETTINGS, framework: chain.framework }))
  if (!written || written.files.length === 0) {
    console.error(`${chain.id}: nothing was written`)
    failed = true
    continue
  }
  const clashes = []
  for (const file of written.files) {
    if (!(file.path in project)) {
      project[file.path] = file.content
      continue
    }
    const merged = merge(file.path, project[file.path], file.content)
    clashes.push(`${file.path}${merged === null ? ' (replaced)' : ' (merged)'}`)
    project[file.path] = merged ?? file.content
  }
  const folder = join(work, chain.id)
  rmSync(folder, { recursive: true, force: true })
  for (const [path, content] of Object.entries(project)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  writeFileSync(join(folder, '.framework'), `${chain.framework}\n`)
  writeFileSync(join(folder, '.clashes'), clashes.map((line) => `${line}\n`).join(''))
  const endpoints = written.plan.resources.flatMap((resource) => resource.endpoints).length
  console.log(`${chain.id}: ${written.files.length} files, ${endpoints} endpoints${clashes.length > 0 ? `; over the CRUD's: ${clashes.join(', ')}` : ''}`)
}
if (failed) process.exit(1)
