/**
 * Registry of the framework writers (Registry pattern): each one spells the same plan in its framework. A new
 * framework is a new writer added here; nothing else changes. Every project also gets its OpenAPI contract and
 * notes that say what was written, what the user still has to do and what security is left to them (decision 29).
 */
import type { ApiDesign } from '../design/design.ts'
import type { Problem } from '../design/validate.ts'
import type { GeneratedFile } from '../export/files.ts'
import type { ControllerContract } from '../importers/contract/controllerContract.ts'
import { buildOpenApi, openApiText } from '../openapi/build.ts'
import type { ControllerSurface } from '../surface/types.ts'
import { planHttp, type HttpPlan } from './plan.ts'
import type { FrameworkId, GenerationSettings } from './settings.ts'
import { aspnetNeeds, writeAspnet } from './aspnetCore.ts'
import { djangoRestNeeds, writeDjangoRest } from './djangoRest.ts'
import { expressNeeds, writeExpress } from './express.ts'
import { fastapiNeeds, writeFastapi } from './fastapi.ts'
import { laravelNeeds, writeLaravel } from './laravel.ts'
import { symfonyNeeds, writeSymfony } from './symfony.ts'
import { nestNeeds, writeNest } from './nestjs.ts'
import { springNeeds, writeSpringBoot } from './springBoot.ts'
import { fileText, lines } from './text.ts'

/** A framework writer: the files of the HTTP layer, and what the user adds to their own application. */
export interface FrameworkWriter {
  id: FrameworkId
  /** The framework's name, as its notes say it */
  name: string
  write: (plan: HttpPlan) => GeneratedFile[]
  needs: (plan: HttpPlan) => string[]
}

export const WRITERS: Partial<Record<FrameworkId, FrameworkWriter>> = {
  springBoot: { id: 'springBoot', name: 'Spring Boot', write: writeSpringBoot, needs: springNeeds },
  fastapi: { id: 'fastapi', name: 'FastAPI', write: writeFastapi, needs: fastapiNeeds },
  djangoRest: { id: 'djangoRest', name: 'Django REST framework', write: writeDjangoRest, needs: djangoRestNeeds },
  express: { id: 'express', name: 'Express', write: writeExpress, needs: expressNeeds },
  nestjs: { id: 'nestjs', name: 'NestJS', write: writeNest, needs: nestNeeds },
  aspnetCore: { id: 'aspnetCore', name: 'ASP.NET Core', write: writeAspnet, needs: aspnetNeeds },
  laravel: { id: 'laravel', name: 'Laravel', write: writeLaravel, needs: laravelNeeds },
  symfony: { id: 'symfony', name: 'Symfony', write: writeSymfony, needs: symfonyNeeds },
}

/** Whether the framework has a writer yet. */
export const isWritten = (framework: FrameworkId) => framework in WRITERS

export interface HttpProject {
  plan: HttpPlan
  files: GeneratedFile[]
}

/** The notes of the project: what was written, what is left to the user, and the security they must add. */
/**
 * The files of the minimal application a project usually has already, with its own contents: a manifest of
 * dependencies, the settings of a tool. Replacing them would lose what they hold (decision 30).
 */
const OWN_FILES =
  /^(requirements.*\.txt|package\.json|tsconfig.*\.json|pom\.xml|.*\.csproj|composer\.json|phpunit\.xml|global\.json|pytest\.ini|\.gitignore|\.env\.example)$/

/** The files written that the user's project may already have, to be merged into theirs, not replaced. */
export const filesToMerge = (files: GeneratedFile[]) =>
  files.map((file) => file.path).filter((path) => OWN_FILES.test(path.split('/').pop()!))

function notesFile(plan: HttpPlan, writer: FrameworkWriter, problems: Problem[], written: GeneratedFile[]): GeneratedFile {
  const merged = filesToMerge(written)
  const ownership = plan.resources.flatMap((resource) =>
    resource.endpoints
      .filter((endpoint) => endpoint.ownership && !endpoint.declared)
      .map((endpoint) => `\`${endpoint.method} ${endpoint.fullPath}\``),
  )
  const left = problems
    .filter((problem) => problem.severity === 'error' && problem.endpoint)
    .map((problem) => `\`${problem.endpoint}\` (${problem.code})`)
  const declared = plan.resources.flatMap((resource) =>
    resource.endpoints.filter((endpoint) => endpoint.declared).map((endpoint) => `\`${endpoint.method} ${endpoint.fullPath}\``),
  )
  const auth = plan.settings.auth
  return {
    path: 'HTTP-LAYER.md',
    content: fileText([
      '# HTTP layer',
      '',
      `The REST API of the controllers, in ${writer.name}, written by Controller2API. The controllers are called as they are: this layer only reads the request, calls them, and answers with the status and the errors of \`openapi.json\`.`,
      '',
      '## Endpoints',
      '',
      plan.resources.flatMap((resource) =>
        resource.endpoints.map(
          (endpoint) =>
            `- \`${endpoint.method} ${endpoint.fullPath}\`: ${endpoint.summary} (${resource.controller}.${endpoint.operation}, ${endpoint.access === 'public' ? 'anyone' : endpoint.access === 'roles' ? `roles ${endpoint.roles.join(', ')}` : 'authenticated'})`,
        ),
      ),
      declared.length > 0 && [
        '',
        `Served by the controllers' own HTTP, as they are: ${declared.join(', ')}. Nothing is written for them; their security is the one their controller declares.`,
      ],
      left.length > 0 && ['', `Left out because their design has an error: ${left.join(', ')}.`],
      plan.unplacedErrors.length > 0 && [
        '',
        `**To do — errors without a place:** the controllers throw ${plan.unplacedErrors.map((error) => `\`${error.name}\``).join(', ')}, but the input does not say where ${plan.unplacedErrors.length === 1 ? 'it lives' : 'they live'}. Until ${plan.unplacedErrors.length === 1 ? 'it is' : 'they are'} imported where the code says \`TODO\`, ${plan.unplacedErrors.length === 1 ? 'it is' : 'they are'} answered as 500.`,
      ],
      plan.settings.hasApp &&
        writer.needs(plan).length > 0 && ['', '## What your application needs', '', writer.needs(plan).map((need) => `- ${need}`)],
      merged.length > 0 && [
        '',
        '## If your project already has some of these files',
        '',
        `The minimal application writes ${merged.map((path) => `\`${path}\``).join(', ')}. If your project has any of them already (the one DB2CRUD wrote, for example), do not replace it: add to yours what this one brings, its dependencies and its settings.`,
      ],
      '',
      '## Security',
      '',
      '- Done here: ' +
        lines(
          auth === 'apiKey' && 'an API key in the `X-API-Key` header, compared in constant time',
          auth === 'jwt' && 'JWT bearer tokens with a fixed algorithm, a required expiry, and audience and issuer when configured',
          auth === 'none' && 'no authentication, as chosen: every endpoint is public',
          plan.settings.validation !== 'none' && 'unknown fields rejected',
          'a body limit of 1 MB',
          'errors without internal details',
          'security headers',
          'CORS closed',
        ).join('; ') +
        '.',
      ownership.length > 0 &&
        `- **To do — whose object it is:** whether the object a key names belongs to the caller depends on your business. Check it where the code says \`TODO(security)\`: ${ownership.join(', ')}.`,
      '- **Not done here:** HTTPS, rate limiting per client, user management and issuing tokens. They depend on where the API runs and on your identity provider.',
      '',
      '## Tests',
      '',
      'The tests call every endpoint over a fake controller: each status, each domain error, the body checks and who may call it. They do not need your services or a database.',
    ]),
  }
}

/**
 * Plans and writes the HTTP layer of a design.
 *
 * @returns The plan and the files, or `null` when the framework has no writer yet.
 */
export function generateHttp(
  design: ApiDesign,
  problems: Problem[],
  surface: ControllerSurface,
  contract: ControllerContract | null,
  settings: GenerationSettings,
): HttpProject | null {
  const plan = planHttp(design, problems, surface, contract, settings)
  const writer = WRITERS[plan.framework]
  if (!writer) return null
  if (plan.resources.length === 0) return { plan, files: [] }
  const title = `${plan.resources.map((resource) => resource.resource).join(', ')} API`
  const written = writer.write(plan)
  return {
    plan,
    files: [
      ...written,
      { path: 'openapi.json', content: openApiText(buildOpenApi(plan, title)) },
      notesFile(plan, writer, problems, written),
    ],
  }
}
