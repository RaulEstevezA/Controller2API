/**
 * The HTTP layer in Symfony 7.4+: one endpoints class per controller with its routes as attributes, which calls the
 * controller through an operations interface and answers (decision 14); an #[Access] attribute checked by a
 * subscriber, a guard with the body limit and the security headers, every error answered as a problem detail;
 * its own service and route configuration files, and WebTestCase tests over a fake (decision 26). Without an
 * application, the minimal Symfony one is written too (decision 21).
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

const SYMFONY = '^7.4 || ^8.0'

const header = (ns: string) => ['<?php', '', 'declare(strict_types=1);', '', `namespace ${ns};`]

function accessOf(endpoint: PlanEndpoint, plan: HttpPlan): string | null {
  if (plan.settings.auth === 'none') return null
  if (endpoint.access === 'public') return "#[Access('public')]"
  if (endpoint.access === 'roles') return `#[Access('roles', [${endpoint.roles.map(php).join(', ')}])]`
  return "#[Access('authenticated')]"
}

function handler(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const { reads, call } = argumentsOf(endpoint, plan, (name) => `$request->query->get(${php(name)})`)
  const path = endpoint.arguments.filter((value) => value.in === 'path').map((value) => `, string $${value.name}`)
  const invoke = `$this->operations->${endpoint.operation}(${call.join(', ')})`
  const access = accessOf(endpoint, plan)
  return [
    '',
    ...phpDoc(`${endpoint.summary}. Calls ${resource.controller}::${endpoint.operation}.`, '    '),
    `    #[Route(${php(endpoint.fullPath)}, name: ${php(endpoint.name)}, methods: [${php(endpoint.method)}])]`,
    access && `    ${access}`,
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
        code.includes('new JsonResponse') && 'use Symfony\\Component\\HttpFoundation\\JsonResponse;',
        'use Symfony\\Component\\HttpFoundation\\Request;',
        code.includes('new Response') && 'use Symfony\\Component\\HttpFoundation\\Response;',
        'use Symfony\\Component\\HttpKernel\\Attribute\\AsController;',
        'use Symfony\\Component\\Routing\\Attribute\\Route;',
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
      '#[AsController]',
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

function accessFiles(plan: HttpPlan, folder: string, ns: string): GeneratedFile[] {
  if (plan.settings.auth === 'none') return []
  return [
    {
      path: `${folder}/Access.php`,
      content: fileText([
        header(ns),
        '',
        phpDoc("Who may call an endpoint: anyone ('public'), any authenticated caller, or the callers with one of the roles."),
        '#[\\Attribute(\\Attribute::TARGET_METHOD)]',
        'final readonly class Access',
        '{',
        "    /** @param 'public'|'authenticated'|'roles' $level @param list<string> $roles */",
        '    public function __construct(public string $level, public array $roles = [])',
        '    {',
        '    }',
        '}',
      ]),
    },
    {
      path: `${folder}/ApiAccess.php`,
      content: fileText([
        header(ns),
        '',
        'use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;',
        'use Symfony\\Component\\HttpKernel\\Event\\ControllerEvent;',
        'use Symfony\\Component\\HttpKernel\\KernelEvents;',
        '',
        phpDoc("Checks the #[Access] of each endpoint before it runs. Endpoints without one are not this layer's, and are left alone."),
        'final class ApiAccess implements EventSubscriberInterface',
        '{',
        '    public static function getSubscribedEvents(): array',
        '    {',
        "        return [KernelEvents::CONTROLLER => 'check'];",
        '    }',
        '',
        '    public function check(ControllerEvent $event): void',
        '    {',
        '        foreach ($event->getAttributes(Access::class) as $access) {',
        "            if ($access->level !== 'public') {",
        '                $request = $event->getRequest();',
        "                Credentials::check($request->headers->get('X-API-Key'), $request->headers->get('Authorization'), $access->roles);",
        '            }',
        '        }',
        '    }',
        '}',
      ]),
    },
  ]
}

function guardFile(folder: string, ns: string): GeneratedFile {
  return {
    path: `${folder}/HttpGuard.php`,
    content: fileText([
      header(ns),
      '',
      'use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;',
      'use Symfony\\Component\\HttpKernel\\Event\\RequestEvent;',
      'use Symfony\\Component\\HttpKernel\\Event\\ResponseEvent;',
      'use Symfony\\Component\\HttpKernel\\KernelEvents;',
      '',
      phpDoc(
        'Guards every request: refuses a body larger than Body::MAX_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer).',
      ),
      'final class HttpGuard implements EventSubscriberInterface',
      '{',
      '    public static function getSubscribedEvents(): array',
      '    {',
      "        return [KernelEvents::REQUEST => ['limit', 256], KernelEvents::RESPONSE => 'secure'];",
      '    }',
      '',
      '    public function limit(RequestEvent $event): void',
      '    {',
      '        $request = $event->getRequest();',
      "        if ((int) $request->headers->get('Content-Length', '0') > Body::MAX_BYTES || strlen($request->getContent()) > Body::MAX_BYTES) {",
      `            $event->setResponse(ApiErrors::problem(413, ${php(PHP_ANSWERS.tooLarge.title)}, ${php(PHP_ANSWERS.tooLarge.detail)}));`,
      '        }',
      '    }',
      '',
      '    public function secure(ResponseEvent $event): void',
      '    {',
      '        $headers = $event->getResponse()->headers;',
      "        $headers->set('X-Content-Type-Options', 'nosniff');",
      "        $headers->set('X-Frame-Options', 'DENY');",
      "        $headers->set('Cache-Control', 'no-store');",
      "        $headers->set('Referrer-Policy', 'no-referrer');",
      '        // PHP names itself in every answer unless expose_php is off',
      "        $headers->remove('X-Powered-By');",
      "        header_remove('X-Powered-By');",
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
        'use Psr\\Log\\LoggerInterface;',
        'use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;',
        'use Symfony\\Component\\HttpFoundation\\JsonResponse;',
        'use Symfony\\Component\\HttpKernel\\Event\\ExceptionEvent;',
        'use Symfony\\Component\\HttpKernel\\Exception\\HttpExceptionInterface;',
        'use Symfony\\Component\\HttpKernel\\KernelEvents;',
        'use Throwable;',
        usesFor(
          plan,
          plan.errors.map((error) => error.name),
          ns,
        ),
      ).sort(),
      '',
      phpDoc(
        'Answers every error as a problem detail (RFC 9457), with the status openapi.json describes: the domain errors of\nthe controllers become 404, 409 and 422; anything unexpected is logged and answered without internal details.',
      ),
      'final class ApiErrors implements EventSubscriberInterface',
      '{',
      '    private const TITLES = [',
      `        404 => ${php(PHP_ANSWERS.notFound.title)},`,
      `        405 => ${php(PHP_ANSWERS.method.title)},`,
      `        413 => ${php(PHP_ANSWERS.tooLarge.title)},`,
      '    ];',
      '',
      '    public function __construct(private readonly ?LoggerInterface $logger = null)',
      '    {',
      '    }',
      '',
      '    public static function getSubscribedEvents(): array',
      '    {',
      "        // Before Symfony's own listener, which would log an expected error (a 404 of the domain) as critical",
      "        return [KernelEvents::EXCEPTION => ['answer', 64]];",
      '    }',
      '',
      '    public static function problem(int $status, string $title, string $detail): JsonResponse',
      '    {',
      "        return new JsonResponse(['title' => $title, 'status' => $status, 'detail' => $detail], $status, ['Content-Type' => 'application/problem+json']);",
      '    }',
      '',
      '    public function answer(ExceptionEvent $event): void',
      '    {',
      '        $event->setResponse($this->problemOf($event->getThrowable()));',
      '    }',
      '',
      '    private function problemOf(Throwable $error): JsonResponse',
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
      '            default => $this->unexpected($error),',
      '        };',
      '    }',
      '',
      '    private function unexpected(Throwable $error): JsonResponse',
      '    {',
      "        $this->logger?->error('Unexpected error', ['exception' => $error]);",
      `        return self::problem(500, ${php(PHP_ANSWERS.unexpected.title)}, ${php(PHP_ANSWERS.unexpected.detail)});`,
      '    }',
      '}',
    ]),
  }
}

/** The relative path from a config folder to the layer's folder (`config/packages` → `../../src/Http/`). */
const fromConfig = (folder: string) => `../../${folder}/`

function configFiles(plan: HttpPlan, folder: string, ns: string): GeneratedFile[] {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  // Classes of the layer that are not services: values, errors and static helpers
  const plain = [
    'Body.php',
    'BadRequest.php',
    'RuleBroken.php',
    'Unauthorized.php',
    'Forbidden.php',
    ...(plan.settings.auth !== 'none' ? ['Access.php', 'Credentials.php'] : []),
  ]
  return [
    {
      path: 'config/packages/controller2api.yaml',
      content: fileText([
        '# The services of the HTTP layer, written by Controller2API.',
        'services:',
        '    _defaults:',
        '        autowire: true',
        '        autoconfigure: true',
        '',
        `    ${ns}\\:`,
        `        resource: '${fromConfig(folder)}'`,
        `        exclude: '${fromConfig(folder)}{${plain.join(',')}}'`,
        '',
        written.map((resource) => [
          `    ${ns}\\${operationsInterface(resource)}:`,
          `        alias: ${ns}\\${operationsAdapter(resource)}`,
          '',
          `    # TODO: ${resource.controller} is built with what its constructor takes (${resource.dependencies.map((dependency) => dependency.type).join(', ') || 'nothing'}): register those as services.`,
          `    ${resource.module ? `${resource.module}\\` : ''}${resource.controller}: ~`,
          '',
        ]),
        '# In the tests, the operations are fakes the tests set',
        'when@test:',
        '    services:',
        written.map((resource) => [
          `        ${ns}\\${operationsInterface(resource)}:`,
          '            synthetic: true',
          '            public: true',
        ]),
      ]),
    },
    {
      path: 'config/routes/controller2api.yaml',
      content: fileText([
        '# The routes of the HTTP layer, written by Controller2API, as openapi.json describes them: without a prefix.',
        'controller2api:',
        `    resource: '${fromConfig(folder)}'`,
        '    type: attribute',
      ]),
    },
  ]
}

const SYMFONY_TESTS: PhpTestFrame = {
  path: (resource) => `tests/Http/${endpointsClass(resource)}Test.php`,
  namespace: 'Tests\\Http',
  base: { use: 'use Symfony\\Bundle\\FrameworkBundle\\Test\\WebTestCase;', name: 'WebTestCase' },
  uses: ['use Symfony\\Bundle\\FrameworkBundle\\KernelBrowser;', 'use Symfony\\Component\\HttpFoundation\\Response;'],
  setUp: ['        $this->client = static::createClient();'],
  fields: ['    private KernelBrowser $client;'],
  register: (operations) => `static::getContainer()->set(${operations}::class, $fake);`,
  send: ['        $this->client->request($method, $uri, [], [], $server, $body);', '        return $this->client->getResponse();'],
  response: 'Response',
}

function applicationFiles(plan: HttpPlan, ns: string): GeneratedFile[] {
  const auth = plan.settings.auth
  const base = ns.split('\\')[0]
  const root = sourceRoot(plan)
  return [
    {
      path: 'composer.json',
      content: `${JSON.stringify(
        {
          name: 'example/api',
          description: 'REST API of the controllers, written by Controller2API',
          type: 'project',
          require: {
            php: `>=${PHP_VERSION}`,
            ...layerRequirements(plan),
            'symfony/framework-bundle': SYMFONY,
            'symfony/runtime': SYMFONY,
            'symfony/yaml': SYMFONY,
          },
          'require-dev': { 'phpunit/phpunit': '^11.5 || ^12.0', 'symfony/browser-kit': SYMFONY },
          autoload: { 'psr-4': { [`${base}\\`]: `${root}/` } },
          'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } },
          config: { 'sort-packages': true, 'allow-plugins': { 'symfony/runtime': true } },
        },
        null,
        4,
      )}\n`,
    },
    {
      path: `${root}/Kernel.php`,
      content: fileText([
        header(base),
        '',
        'use Symfony\\Bundle\\FrameworkBundle\\Kernel\\MicroKernelTrait;',
        'use Symfony\\Component\\HttpKernel\\Kernel as BaseKernel;',
        '',
        phpDoc('The minimal Symfony application around the HTTP layer, written by Controller2API.'),
        'final class Kernel extends BaseKernel',
        '{',
        '    use MicroKernelTrait;',
        '}',
      ]),
    },
    {
      path: 'config/bundles.php',
      content: fileText([
        '<?php',
        '',
        'declare(strict_types=1);',
        '',
        'return [',
        "    Symfony\\Bundle\\FrameworkBundle\\FrameworkBundle::class => ['all' => true],",
        '];',
      ]),
    },
    {
      path: 'config/packages/framework.yaml',
      content: fileText([
        'framework:',
        "    secret: '%env(default::APP_SECRET)%'",
        '    http_method_override: false',
        '    handle_all_throwables: true',
        '',
        'when@test:',
        '    framework:',
        '        test: true',
      ]),
    },
    {
      path: 'public/index.php',
      content: fileText([
        '<?php',
        '',
        'declare(strict_types=1);',
        '',
        `use ${base}\\Kernel;`,
        '',
        "require_once dirname(__DIR__) . '/vendor/autoload_runtime.php';",
        '',
        "return static fn (array $context) => new Kernel($context['APP_ENV'], (bool) $context['APP_DEBUG']);",
      ]),
    },
    {
      path: 'tests/bootstrap.php',
      content: fileText(['<?php', '', 'declare(strict_types=1);', '', "require dirname(__DIR__) . '/vendor/autoload.php';"]),
    },
    {
      path: 'phpunit.xml',
      content: fileText([
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd" bootstrap="tests/bootstrap.php" colors="true">',
        '    <testsuites>',
        '        <testsuite name="Http">',
        '            <directory>tests/Http</directory>',
        '        </testsuite>',
        '    </testsuites>',
        '    <php>',
        '        <server name="APP_ENV" value="test" force="true"/>',
        '        <server name="APP_DEBUG" value="0" force="true"/>',
        `        <server name="KERNEL_CLASS" value="${base}\\Kernel"/>`,
        '    </php>',
        '</phpunit>',
      ]),
    },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
        'APP_ENV=prod',
        '# Errors never show internal details',
        'APP_DEBUG=0',
        'APP_SECRET=',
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
    { path: '.gitignore', content: fileText(['/vendor/', '/var/', '.env', '.phpunit.cache/']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function symfonyNeeds(plan: HttpPlan): string[] {
  return lines(
    plan.settings.auth === 'jwt' && 'Dependency: `firebase/php-jwt`; for the tests, `symfony/browser-kit`.',
    plan.settings.auth !== 'jwt' && 'For the tests: `symfony/browser-kit`.',
    '`config/packages/controller2api.yaml` and `config/routes/controller2api.yaml` load the layer as they are: keep them beside your own configuration.',
    'Register what each controller takes (its services or repositories) as services, where the configuration says `TODO`.',
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the Symfony HTTP layer of a plan. */
export function writeSymfony(plan: HttpPlan): GeneratedFile[] {
  const ns = layerNamespace(plan)
  const folder = layerFolder(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const credentials = credentialsFile(plan, folder, ns)
  const files: GeneratedFile[] = [
    ...configFiles(plan, folder, ns),
    ...written.flatMap((resource) => [endpointsFile(resource, plan, folder, ns), ...operationsFiles(resource, plan, folder, ns)]),
    errorsFile(plan, folder, ns),
    guardFile(folder, ns),
    bodyFile(folder, ns),
    ...layerErrorFiles(folder, ns),
    ...accessFiles(plan, folder, ns),
    ...(credentials ? [credentials] : []),
    ...written.map((resource) => phpTestFile(resource, plan, ns, SYMFONY_TESTS)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, ns))
  return files
}
