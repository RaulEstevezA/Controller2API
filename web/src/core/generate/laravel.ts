/**
 * The HTTP layer in Laravel 12+: the routes in `routes/controller2api.php`, one endpoints class per controller that
 * calls it through an operations interface and answers (decision 14), a middleware for who may call each route,
 * a guard with the body limit and the security headers, every error answered as a problem detail, a service
 * provider that binds the operations, and feature tests over a fake (decision 26). Without an application, the
 * minimal Laravel one is written too (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanResource } from './plan.ts'
import {
  argumentsOf,
  bodyFile,
  credentialsFile,
  endpointsClass,
  ERROR_ANSWERS,
  layerErrorFiles,
  layerFolder,
  layerNamespace,
  layerRequirements,
  operationsAdapter,
  operationsFiles,
  operationsInterface,
  php,
  PHP_ANSWERS,
  PHP_VERSION,
  phpDoc,
  sourceRoot,
  usesFor,
} from './phpCommon.ts'
import { phpTestFile, type PhpTestFrame } from './phpTests.ts'
import { writtenEndpoints } from './samples.ts'
import { fileText, lines, type Line } from './text.ts'

const header = (ns: string) => ['<?php', '', 'declare(strict_types=1);', '', `namespace ${ns};`]

function middlewareOf(endpoint: PlanEndpoint, plan: HttpPlan): string | null {
  if (plan.settings.auth === 'none' || endpoint.access === 'public') return null
  return endpoint.access === 'roles' ? `ApiAccess::class . ${php(`:${endpoint.roles.join(',')}`)}` : 'ApiAccess::class'
}

function handler(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const { reads, call } = argumentsOf(endpoint, plan, (name) => `$request->query(${php(name)})`)
  const path = endpoint.arguments.filter((value) => value.in === 'path').map((value) => `, string $${value.name}`)
  const invoke = `$this->operations->${endpoint.operation}(${call.join(', ')})`
  return [
    '',
    ...phpDoc(`${endpoint.summary}. Calls ${resource.controller}::${endpoint.operation}.`, '    '),
    `    public function ${endpoint.name}(Request $request${path.join('')}): ${endpoint.response ? 'JsonResponse' : 'Response'}`,
    '    {',
    endpoint.ownership &&
      '        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    reads,
    endpoint.response
      ? `        return new JsonResponse(${invoke}, ${endpoint.status});`
      : [`        ${invoke};`, `        return new Response('', ${endpoint.status});`],
    '    }',
  ]
}

function endpointsFile(resource: PlanResource, plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  const endpoints = writtenEndpoints(resource.endpoints)
  const handlers = endpoints.flatMap((endpoint) => handler(endpoint, resource, plan))
  const code = lines(...handlers).join('\n')
  return {
    path: `${folder}/${endpointsClass(resource)}.php`,
    content: fileText([
      header(ns),
      '',
      lines(
        code.includes('new JsonResponse') && 'use Illuminate\\Http\\JsonResponse;',
        'use Illuminate\\Http\\Request;',
        code.includes('new Response') && 'use Illuminate\\Http\\Response;',
        usesFor(
          plan,
          endpoints.flatMap((endpoint) => (endpoint.body && 'type' in endpoint.body ? [endpoint.body.type] : [])),
          ns,
        ),
      ).sort(),
      '',
      phpDoc(
        `The HTTP endpoints of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.\nWritten by Controller2API; ${resource.controller} itself knows nothing of HTTP.`,
      ),
      `final class ${endpointsClass(resource)}`,
      '{',
      `    public function __construct(private readonly ${operationsInterface(resource)} $operations)`,
      '    {',
      '    }',
      handlers,
      '}',
    ]),
  }
}

function routesFile(plan: HttpPlan, ns: string): GeneratedFile {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  return {
    path: 'routes/controller2api.php',
    content: fileText([
      '<?php',
      '',
      '// The routes of the HTTP layer, written by Controller2API: load them without a prefix, as openapi.json describes them.',
      '',
      'declare(strict_types=1);',
      '',
      lines(
        plan.settings.auth !== 'none' && `use ${ns}\\ApiAccess;`,
        written.map((resource) => `use ${ns}\\${endpointsClass(resource)};`),
        `use ${ns}\\HttpGuard;`,
        'use Illuminate\\Support\\Facades\\Route;',
      ).sort(),
      '',
      'Route::middleware(HttpGuard::class)->group(function (): void {',
      written.flatMap((resource) =>
        writtenEndpoints(resource.endpoints).map((endpoint) => {
          const middleware = middlewareOf(endpoint, plan)
          return `    Route::${endpoint.method.toLowerCase()}(${php(endpoint.fullPath)}, [${endpointsClass(resource)}::class, ${php(endpoint.name)}])${middleware ? `->middleware(${middleware})` : ''};`
        }),
      ),
      '});',
    ]),
  }
}

function accessFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile | null {
  if (plan.settings.auth === 'none') return null
  return {
    path: `${folder}/ApiAccess.php`,
    content: fileText([
      header(ns),
      '',
      'use Closure;',
      'use Illuminate\\Http\\Request;',
      'use Symfony\\Component\\HttpFoundation\\Response;',
      '',
      phpDoc('Who may call a route: an authenticated caller, or one with one of the roles given to the middleware.'),
      'final class ApiAccess',
      '{',
      '    public function handle(Request $request, Closure $next, string ...$roles): Response',
      '    {',
      "        Credentials::check($request->header('X-API-Key'), $request->header('Authorization'), $roles);",
      '        return $next($request);',
      '    }',
      '}',
    ]),
  }
}

function guardFile(folder: string, ns: string): GeneratedFile {
  return {
    path: `${folder}/HttpGuard.php`,
    content: fileText([
      header(ns),
      '',
      'use Closure;',
      'use Illuminate\\Http\\Request;',
      'use Symfony\\Component\\HttpFoundation\\Response;',
      '',
      phpDoc(
        'Guards every request: refuses a body larger than Body::MAX_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer).',
      ),
      'final class HttpGuard',
      '{',
      '    public function handle(Request $request, Closure $next): Response',
      '    {',
      "        $length = (int) $request->server('CONTENT_LENGTH', '0');",
      '        $response = $length > Body::MAX_BYTES || strlen($request->getContent()) > Body::MAX_BYTES',
      `            ? ApiErrors::problem(413, ${php(PHP_ANSWERS.tooLarge.title)}, ${php(PHP_ANSWERS.tooLarge.detail)})`,
      '            : $next($request);',
      "        $response->headers->set('X-Content-Type-Options', 'nosniff');",
      "        $response->headers->set('X-Frame-Options', 'DENY');",
      "        $response->headers->set('Cache-Control', 'no-store');",
      "        $response->headers->set('Referrer-Policy', 'no-referrer');",
      '        // PHP names itself in every answer unless expose_php is off',
      "        $response->headers->remove('X-Powered-By');",
      "        header_remove('X-Powered-By');",
      '        return $response;',
      '    }',
      '}',
    ]),
  }
}

function errorsFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  return {
    path: `${folder}/ApiErrors.php`,
    content: fileText([
      header(ns),
      '',
      lines(
        'use Illuminate\\Foundation\\Configuration\\Exceptions;',
        'use Illuminate\\Http\\JsonResponse;',
        'use Symfony\\Component\\HttpKernel\\Exception\\HttpExceptionInterface;',
        'use Throwable;',
        usesFor(
          plan,
          plan.errors.map((error) => error.name),
          ns,
        ),
      ).sort(),
      '',
      phpDoc(
        'Answers every error as a problem detail (RFC 9457), with the status openapi.json describes: the domain errors of\nthe controllers become 404, 409 and 422; anything unexpected is reported and answered without internal details.\nCall ApiErrors::register($exceptions) in withExceptions of bootstrap/app.php.',
      ),
      'final class ApiErrors',
      '{',
      '    private const TITLES = [',
      `        404 => ${php(PHP_ANSWERS.notFound.title)},`,
      `        405 => ${php(PHP_ANSWERS.method.title)},`,
      `        413 => ${php(PHP_ANSWERS.tooLarge.title)},`,
      '    ];',
      '',
      '    public static function problem(int $status, string $title, string $detail): JsonResponse',
      '    {',
      "        return new JsonResponse(['title' => $title, 'status' => $status, 'detail' => $detail], $status, ['Content-Type' => 'application/problem+json']);",
      '    }',
      '',
      '    public static function register(Exceptions $exceptions): void',
      '    {',
      plan.errors.length > 0 && `        $exceptions->dontReport([${plan.errors.map((error) => `${error.name}::class`).join(', ')}]);`,
      '        $exceptions->dontReport([BadRequest::class, RuleBroken::class, Unauthorized::class, Forbidden::class]);',
      '        $exceptions->render(static fn (Throwable $error) => self::answer($error));',
      '    }',
      '',
      '    public static function answer(Throwable $error): JsonResponse',
      '    {',
      '        return match (true) {',
      plan.errors.map(
        (error) =>
          `            $error instanceof ${error.name} => self::problem(${ERROR_ANSWERS[error.kind].code}, ${php(ERROR_ANSWERS[error.kind].title)}, $error->getMessage()),`,
      ),
      plan.unplacedErrors.map(
        (error) =>
          `            // TODO: the controllers throw ${error.name}, but the input does not say its namespace. Import it and answer it with ${ERROR_ANSWERS[error.kind].code}.`,
      ),
      `            $error instanceof BadRequest => self::problem(400, ${php(PHP_ANSWERS.badRequest.title)}, $error->getMessage()),`,
      `            $error instanceof RuleBroken => self::problem(422, ${php(PHP_ANSWERS.rule.title)}, $error->getMessage()),`,
      `            $error instanceof Unauthorized => self::problem(401, ${php(PHP_ANSWERS.unauthorized.title)}, ${php(PHP_ANSWERS.unauthorized.detail)}),`,
      `            $error instanceof Forbidden => self::problem(403, ${php(PHP_ANSWERS.forbidden.title)}, ${php(PHP_ANSWERS.forbidden.detail)}),`,
      "            $error instanceof HttpExceptionInterface => self::problem($error->getStatusCode(), self::TITLES[$error->getStatusCode()] ?? 'The request cannot be answered', self::TITLES[$error->getStatusCode()] ?? 'The request cannot be answered'),",
      `            default => self::problem(500, ${php(PHP_ANSWERS.unexpected.title)}, ${php(PHP_ANSWERS.unexpected.detail)}),`,
      '        };',
      '    }',
      '}',
    ]),
  }
}

function providerFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  return {
    path: `${folder}/HttpServiceProvider.php`,
    content: fileText([
      header(ns),
      '',
      'use Illuminate\\Support\\ServiceProvider;',
      '',
      phpDoc(
        'Binds the operations the endpoints call to the controllers. Laravel builds each controller with what its\nconstructor takes: TODO: register those (its services or repositories) if the container cannot build them.',
      ),
      'final class HttpServiceProvider extends ServiceProvider',
      '{',
      '    public function register(): void',
      '    {',
      written.map(
        (resource) => `        $this->app->bind(${operationsInterface(resource)}::class, ${operationsAdapter(resource)}::class);`,
      ),
      '    }',
      '}',
    ]),
  }
}

/** The frame of the tests in Laravel: its TestCase, the container's instance and its call(). */
const LARAVEL_TESTS: PhpTestFrame = {
  path: (resource) => `tests/Feature/${endpointsClass(resource)}Test.php`,
  namespace: 'Tests\\Feature',
  base: { use: 'use Tests\\TestCase;', name: 'TestCase' },
  uses: ['use Illuminate\\Testing\\TestResponse;'],
  setUp: [],
  fields: [],
  register: (operations) => `$this->app->instance(${operations}::class, $fake);`,
  send: ['        return $this->call($method, $uri, [], [], [], $server, $body);'],
  response: 'TestResponse',
}

function applicationFiles(plan: HttpPlan, ns: string): GeneratedFile[] {
  const auth = plan.settings.auth
  const root = sourceRoot(plan)
  const base = ns.split('\\')[0]
  const keep = (path: string) => ({ path: `${path}/.gitignore`, content: '*\n!.gitignore\n' })
  return [
    {
      path: 'composer.json',
      content: `${JSON.stringify(
        {
          name: 'example/api',
          description: 'REST API of the controllers, written by Controller2API',
          type: 'project',
          require: { php: `>=${PHP_VERSION}`, 'laravel/framework': '^12.0 || ^13.0', ...layerRequirements(plan) },
          'require-dev': { 'phpunit/phpunit': '^11.5 || ^12.0' },
          autoload: { 'psr-4': { [`${base}\\`]: `${root}/` } },
          'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
          config: { 'sort-packages': true },
        },
        null,
        4,
      )}\n`,
    },
    {
      path: 'bootstrap/app.php',
      content: fileText([
        '<?php',
        '',
        '// The minimal Laravel application around the HTTP layer, written by Controller2API.',
        '',
        'declare(strict_types=1);',
        '',
        `use ${ns}\\ApiErrors;`,
        'use Illuminate\\Foundation\\Application;',
        'use Illuminate\\Foundation\\Configuration\\Exceptions;',
        'use Illuminate\\Foundation\\Configuration\\Middleware;',
        '',
        'return Application::configure(basePath: dirname(__DIR__))',
        "    ->withRouting(api: __DIR__ . '/../routes/controller2api.php', apiPrefix: '')",
        '    ->withMiddleware(function (Middleware $middleware): void {',
        '    })',
        '    ->withExceptions(function (Exceptions $exceptions): void {',
        '        ApiErrors::register($exceptions);',
        '    })',
        '    ->create();',
      ]),
    },
    {
      path: 'bootstrap/providers.php',
      content: fileText(['<?php', '', 'declare(strict_types=1);', '', 'return [', `    ${ns}\\HttpServiceProvider::class,`, '];']),
    },
    keep('bootstrap/cache'),
    keep('storage/framework/cache'),
    keep('storage/framework/views'),
    keep('storage/logs'),
    {
      path: 'public/index.php',
      content: fileText([
        '<?php',
        '',
        'declare(strict_types=1);',
        '',
        'use Illuminate\\Http\\Request;',
        '',
        "require __DIR__ . '/../vendor/autoload.php';",
        '',
        "(require_once __DIR__ . '/../bootstrap/app.php')->handleRequest(Request::capture());",
      ]),
    },
    {
      path: 'artisan',
      content: fileText([
        '#!/usr/bin/env php',
        '<?php',
        '',
        'use Symfony\\Component\\Console\\Input\\ArgvInput;',
        '',
        "require __DIR__ . '/vendor/autoload.php';",
        '',
        "exit((require_once __DIR__ . '/bootstrap/app.php')->handleCommand(new ArgvInput()));",
      ]),
    },
    {
      path: 'tests/TestCase.php',
      content: fileText([
        '<?php',
        '',
        'declare(strict_types=1);',
        '',
        'namespace Tests;',
        '',
        'use Illuminate\\Foundation\\Testing\\TestCase as BaseTestCase;',
        '',
        '/** The base of the tests: the application of bootstrap/app.php. */',
        'abstract class TestCase extends BaseTestCase',
        '{',
        '}',
      ]),
    },
    {
      path: 'phpunit.xml',
      content: fileText([
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd" bootstrap="vendor/autoload.php" colors="true">',
        '    <testsuites>',
        '        <testsuite name="Feature">',
        '            <directory>tests/Feature</directory>',
        '        </testsuite>',
        '    </testsuites>',
        '    <php>',
        '        <env name="APP_ENV" value="testing"/>',
        '        <env name="APP_DEBUG" value="false"/>',
        '        <env name="CACHE_STORE" value="array"/>',
        '        <env name="LOG_CHANNEL" value="null"/>',
        '    </php>',
        '</phpunit>',
      ]),
    },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Copy it to .env and fill it in. Never commit real values.',
        'APP_ENV=production',
        '# Errors never show internal details',
        'APP_DEBUG=false',
        auth === 'apiKey' && [
          '',
          '# Accepted API keys, separated by commas. Use long random values. Without them no request is accepted.',
          'API_KEYS=',
        ],
        auth === 'jwt' && [
          '',
          '# Secret that signs the tokens of your identity provider (at least 32 bytes). Without it every protected request is rejected.',
          'JWT_SECRET=',
          '# Optional: expected audience and issuer of the tokens',
          'JWT_AUDIENCE=',
          'JWT_ISSUER=',
        ],
      ]),
    },
    { path: '.gitignore', content: fileText(['/vendor/', '.env', '.phpunit.result.cache', '.phpunit.cache/']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function laravelNeeds(plan: HttpPlan): string[] {
  const ns = layerNamespace(plan)
  return lines(
    plan.settings.auth === 'jwt' && 'Dependency: `firebase/php-jwt`.',
    "Load `routes/controller2api.php` without a prefix: in `bootstrap/app.php`, `->withRouting(api: __DIR__ . '/../routes/controller2api.php', apiPrefix: '')`, or require it from your routes.",
    `In \`withExceptions\` of \`bootstrap/app.php\`: \`${ns}\\ApiErrors::register($exceptions)\`. It answers every error as a problem detail.`,
    `Add \`${ns}\\HttpServiceProvider\` to \`bootstrap/providers.php\`.`,
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the Laravel HTTP layer of a plan. */
export function writeLaravel(plan: HttpPlan): GeneratedFile[] {
  const ns = layerNamespace(plan)
  const folder = layerFolder(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const access = accessFile(plan, folder, ns)
  const credentials = credentialsFile(plan, folder, ns)
  const files: GeneratedFile[] = [
    routesFile(plan, ns),
    ...written.flatMap((resource) => [endpointsFile(resource, plan, folder, ns), ...operationsFiles(resource, plan, folder, ns)]),
    providerFile(plan, folder, ns),
    errorsFile(plan, folder, ns),
    guardFile(folder, ns),
    bodyFile(folder, ns),
    ...layerErrorFiles(folder, ns),
    ...(access ? [access] : []),
    ...(credentials ? [credentials] : []),
    ...written.map((resource) => phpTestFile(resource, plan, ns, LARAVEL_TESTS)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, ns))
  return files
}
