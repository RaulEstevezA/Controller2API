/**
 * What the PHP writers (Laravel, Symfony) share, framework-free: where the layer goes and its namespace, the
 * operations interface the endpoints call (the controllers are final, so the tests stand a fake in for the
 * interface), the reading and checking of a JSON body, the credentials (an API key, or a JWT with
 * firebase/php-jwt), the errors the layer raises, and the samples of the tests.
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanField, PlanResource } from './plan.ts'
import { ANSWERS, bodyFields, ERROR_ANSWERS, MAX_BODY_BYTES, upperFirst, writtenEndpoints } from './samples.ts'
import { fileText, lines, sampleOf, type Line } from './text.ts'

export const PHP_VERSION = '8.4'
export const JWT_PACKAGE = { name: 'firebase/php-jwt', version: '^6.11 || ^7.0' }

/** A PHP string literal. */
export const php = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** A PHP literal of a JSON value. */
export function phpValue(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string') return php(value)
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return `[${value.map(phpValue).join(', ')}]`
  return `[${Object.entries(value as Record<string, unknown>)
    .map(([key, item]) => `${php(key)} => ${phpValue(item)}`)
    .join(', ')}]`
}

export const phpDoc = (text: string, indent = '') => {
  const body = text.split('\n')
  return body.length === 1 ? [`${indent}/** ${body[0]} */`] : [`${indent}/**`, ...body.map((line) => `${indent} * ${line}`), `${indent} */`]
}

/** The namespace of the layer, beside the controllers' (`App\Controller` → `App\Http`). */
export function layerNamespace(plan: HttpPlan): string {
  const controllers = plan.resources[0]?.module || plan.modules[plan.resources[0]?.controller ?? ''] || 'App\\Controller'
  const parts = controllers.split('\\')
  return parts.length > 1 ? [...parts.slice(0, -1), 'Http'].join('\\') : `${controllers}\\Http`
}

/** The folder of the layer, beside the controllers' (`src/Controller/BookController.php` → `src/Http`). */
export function layerFolder(plan: HttpPlan): string {
  const file = plan.locations[plan.resources[0]?.controller ?? '']?.file
  if (!file) return 'src/Http'
  const parts = file.split('/').slice(0, -1)
  return [...parts.slice(0, -1), 'Http'].join('/') || 'Http'
}

/** The folder the root namespace maps to (`src` for `App\` in `src/Controller/…`), for the minimal application. */
export function sourceRoot(plan: HttpPlan): string {
  const folder = layerFolder(plan)
  return folder.split('/').slice(0, -1).join('/') || 'src'
}

/** The `use` lines a file needs for names of the input outside its namespace. */
export function usesFor(plan: HttpPlan, names: Iterable<string>, own: string): string[] {
  const found = new Set<string>()
  for (const text of names)
    for (const name of text.match(/[A-Za-z_]\w*/g) ?? []) {
      const module = plan.modules[name]
      if (module && module !== own) found.add(`${module}\\${name}`)
    }
  return [...found].sort().map((name) => `use ${name};`)
}

export const operationsInterface = (resource: PlanResource) => `${upperFirst(resource.resource)}Operations`
export const operationsAdapter = (resource: PlanResource) => `Controller${upperFirst(resource.resource)}Operations`
export const endpointsClass = (resource: PlanResource) => `${upperFirst(resource.resource)}Endpoints`

/** The distinct operations of a resource's written endpoints, in order. */
export function operationsOf(resource: PlanResource): PlanEndpoint[] {
  const seen = new Set<string>()
  return writtenEndpoints(resource.endpoints).filter((endpoint) => !seen.has(endpoint.operation) && seen.add(endpoint.operation))
}

const phpType = (type: string | null) => type ?? 'mixed'

export function phpSignature(endpoint: PlanEndpoint): string {
  const parameters = endpoint.arguments.map(
    (value) => `${phpType(value.type)} $${value.name}${value.default !== undefined ? ` = ${value.default}` : ''}`,
  )
  return `public function ${endpoint.operation}(${parameters.join(', ')}): ${endpoint.returns || 'mixed'}`
}

const header = (ns: string) => ['<?php', '', 'declare(strict_types=1);', '', `namespace ${ns};`]

/** The interface of the operations of a resource and its adapter over the controller. */
export function operationsFiles(resource: PlanResource, plan: HttpPlan, folder: string, ns: string): GeneratedFile[] {
  const operations = operationsOf(resource)
  const types = operations.flatMap((endpoint) => [endpoint.returns, ...endpoint.arguments.map((value) => value.type ?? '')])
  return [
    {
      path: `${folder}/${operationsInterface(resource)}.php`,
      content: fileText([
        header(ns),
        '',
        usesFor(plan, types, ns),
        '',
        phpDoc(
          `What the endpoints of ${resource.resource} call: the operations of ${resource.controller}, so the tests can stand a fake in for it.`,
        ),
        `interface ${operationsInterface(resource)}`,
        '{',
        operations.flatMap((endpoint, index) => [
          index > 0 && '',
          phpDoc(`${endpoint.summary}.`, '    '),
          `    ${phpSignature(endpoint)};`,
        ]),
        '}',
      ]),
    },
    {
      path: `${folder}/${operationsAdapter(resource)}.php`,
      content: fileText([
        header(ns),
        '',
        usesFor(plan, [resource.controller, ...types], ns),
        '',
        phpDoc(`The operations of ${resource.resource}, each one calling ${resource.controller} as it is.`),
        `final class ${operationsAdapter(resource)} implements ${operationsInterface(resource)}`,
        '{',
        `    public function __construct(private readonly ${resource.controller} $controller)`,
        '    {',
        '    }',
        operations.map((endpoint) => [
          '',
          `    ${phpSignature(endpoint)}`,
          '    {',
          `        ${endpoint.returns === 'void' ? '' : 'return '}$this->controller->${endpoint.operation}(${endpoint.arguments.map((value) => `$${value.name}`).join(', ')});`,
          '    }',
        ]),
        '}',
      ]),
    },
  ]
}

/** The three errors the layer raises itself, one file each. */
export function layerErrorFiles(folder: string, ns: string): GeneratedFile[] {
  const error = (name: string, doc: string) => ({
    path: `${folder}/${name}.php`,
    content: fileText([header(ns), '', phpDoc(doc), `final class ${name} extends \\RuntimeException`, '{', '}']),
  })
  return [
    error('BadRequest', 'A request the API refuses before calling the controller: answered as 400.'),
    error('Unauthorized', 'A request without valid credentials: answered as 401.'),
    error('Forbidden', 'A request whose credentials do not allow it: answered as 403.'),
    error('RuleBroken', 'A body whose values break a rule of its type (a length, a range, an e-mail): answered as 422.'),
  ]
}

/** The reading and checking of what a request carries, framework-free. */
export function bodyFile(folder: string, ns: string): GeneratedFile {
  return {
    path: `${folder}/Body.php`,
    content: fileText([
      header(ns),
      '',
      phpDoc(
        "Checks of what a request carries, before the controller gets it: each field of a JSON body in its kind, no field\nthe body's type does not have, and the values of the path. A failed check is a BadRequest (400).",
      ),
      'final class Body',
      '{',
      `    public const MAX_BYTES = ${MAX_BODY_BYTES};`,
      '',
      '    /**',
      '     * The body, read and checked against its rules.',
      '     *',
      '     * @param array<string, array<string, mixed>> $rules',
      "     * @param 'http'|'rules'|'none' $level",
      '     * @return array<string, mixed>',
      '     */',
      '    public static function read(string $content, array $rules, string $level): array',
      '    {',
      "        if (!str_starts_with(ltrim($content), '{')) {",
      "            throw new BadRequest('The body must be a JSON object');",
      '        }',
      '        try {',
      '            $values = json_decode($content, true, 512, JSON_THROW_ON_ERROR);',
      '        } catch (\\JsonException) {',
      "            throw new BadRequest('The body is not valid JSON');",
      '        }',
      "        if ($level === 'none') {",
      '            return array_intersect_key($values, $rules);',
      '        }',
      '        foreach (array_keys($values) as $name) {',
      '            if (!array_key_exists($name, $rules)) {',
      '                throw new BadRequest("Unknown field: {$name}");',
      '            }',
      '        }',
      '        foreach ($rules as $name => $rule) {',
      '            $value = $values[$name] ?? null;',
      '            if ($value === null) {',
      "                if (!$rule['optional']) {",
      '                    throw new BadRequest("Missing field: {$name}");',
      '                }',
      "            } elseif ($rule['kind'] !== null && !self::isOfKind($value, $rule['kind'])) {",
      '                throw new BadRequest("Wrong type: {$name}");',
      '            } elseif (!self::keepsRules($value, $rule)) {',
      '                throw new RuleBroken("A rule of {$name} is broken");',
      '            }',
      '        }',
      '        return $values;',
      '    }',
      '',
      '    /**',
      '     * Whether a value keeps the rules of its field: lengths, range, e-mail.',
      '     *',
      '     * @param array<string, mixed> $rule',
      '     */',
      '    private static function keepsRules(mixed $value, array $rule): bool',
      '    {',
      '        if (is_string($value)) {',
      '            $length = mb_strlen($value);',
      "            if ((isset($rule['minLength']) && $length < $rule['minLength']) || (isset($rule['maxLength']) && $length > $rule['maxLength'])) {",
      '                return false;',
      '            }',
      "            if (!empty($rule['email']) && filter_var($value, FILTER_VALIDATE_EMAIL) === false) {",
      '                return false;',
      '            }',
      '        }',
      '        if (is_int($value) || is_float($value)) {',
      "            if ((isset($rule['minimum']) && $value < $rule['minimum']) || (isset($rule['maximum']) && $value > $rule['maximum'])) {",
      '                return false;',
      '            }',
      '        }',
      '        return true;',
      '    }',
      '',
      '    /** An integer of the path. */',
      '    public static function int(string $text): int',
      '    {',
      "        if (preg_match('/^-?\\d+$/', $text) !== 1) {",
      "            throw new BadRequest('A value of the path is not a number');",
      '        }',
      '        return (int) $text;',
      '    }',
      '',
      '    /**',
      '     * An object of a type of the input from the values of a body, each one given to the constructor parameter of its',
      "     * name: one left out takes the parameter's default, or null when it may be null; dates, backed enums and Patch are read",
      '     * into their class.',
      '     *',
      '     * @template T of object',
      '     * @param class-string<T> $type',
      '     * @param array<string, mixed> $values',
      '     * @return T',
      '     */',
      '    public static function make(string $type, array $values): object',
      '    {',
      '        // An Eloquent model takes its attributes, not arguments of its constructor',
      "        if (is_subclass_of($type, 'Illuminate\\\\Database\\\\Eloquent\\\\Model')) {",
      '            return (new $type())->forceFill($values);',
      '        }',
      '        $constructor = (new \\ReflectionClass($type))->getConstructor();',
      '        if ($constructor === null) {',
      '            return new $type();',
      '        }',
      '        $arguments = [];',
      '        foreach ($constructor->getParameters() as $parameter) {',
      '            $name = $parameter->getName();',
      '            if (array_key_exists($name, $values)) {',
      '                $arguments[$name] = self::asParameter($parameter, $values[$name]);',
      '            } elseif ($parameter->isDefaultValueAvailable()) {',
      '                continue;',
      '            } elseif ($parameter->allowsNull()) {',
      '                $arguments[$name] = null;',
      '            } else {',
      '                throw new BadRequest("Missing field: {$name}");',
      '            }',
      '        }',
      '        return new $type(...$arguments);',
      '    }',
      '',
      '    /** A value of a body in the class its parameter takes: a date, a backed enum, or as it is. */',
      '    private static function asParameter(\\ReflectionParameter $parameter, mixed $value): mixed',
      '    {',
      '        $type = $parameter->getType();',
      "        // DB2CRUD's field of an update: a field that comes, even as null, is Patch::of(its value)",
      "        if ($type instanceof \\ReflectionNamedType && !$type->isBuiltin() && method_exists($type->getName(), 'of')",
      "            && (new \\ReflectionClass($type->getName()))->getShortName() === 'Patch') {",
      '            return $type->getName()::of($value);',
      '        }',
      '        if ($value === null || !$type instanceof \\ReflectionNamedType || $type->isBuiltin()) {',
      '            return $value;',
      '        }',
      '        $class = $type->getName();',
      '        if (is_string($value) && is_a($class, \\DateTimeInterface::class, true)) {',
      '            try {',
      '                return $class === \\DateTimeInterface::class ? new \\DateTimeImmutable($value) : new $class($value);',
      '            } catch (\\Exception) {',
      '                throw new BadRequest("Not a date: {$parameter->getName()}");',
      '            }',
      '        }',
      '        if ((is_string($value) || is_int($value)) && is_subclass_of($class, \\BackedEnum::class)) {',
      '            return $class::tryFrom($value) ?? throw new BadRequest("Not one of its values: {$parameter->getName()}");',
      '        }',
      '        return $value;',
      '    }',
      '',
      '    /** A value of the query that pages a list: the fallback when it is left out, and never past its limits. */',
      '    public static function page(mixed $text, int $fallback, int $minimum, ?int $maximum = null): int',
      '    {',
      '        if ($text === null) {',
      '            return $fallback;',
      '        }',
      "        if (!is_string($text) || preg_match('/^-?\\d+$/', $text) !== 1) {",
      "            throw new BadRequest('A value of the query is not a number');",
      '        }',
      '        $value = max((int) $text, $minimum);',
      '        return $maximum === null ? $value : min($value, $maximum);',
      '    }',
      '',
      '    /** A number of the path. */',
      '    public static function float(string $text): float',
      '    {',
      '        if (!is_numeric($text)) {',
      "            throw new BadRequest('A value of the path is not a number');",
      '        }',
      '        return (float) $text;',
      '    }',
      '',
      '    private static function isOfKind(mixed $value, string $kind): bool',
      '    {',
      '        return match ($kind) {',
      "            'string' => is_string($value),",
      "            'integer' => is_int($value),",
      "            'number', 'decimal' => is_int($value) || is_float($value),",
      "            'boolean' => is_bool($value),",
      "            'date' => is_string($value) && preg_match('/^\\d{4}-\\d{2}-\\d{2}$/', $value) === 1,",
      "            'datetime' => is_string($value) && strtotime($value) !== false,",
      "            'uuid' => is_string($value) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $value) === 1,",
      "            'array' => is_array($value) && array_is_list($value),",
      "            'object' => is_array($value) && ($value === [] || !array_is_list($value)),",
      '            default => true,',
      '        };',
      '    }',
      '}',
    ]),
  }
}

/** The check of the credentials of a request, framework-free; `null` without authentication. */
export function credentialsFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  return {
    path: `${folder}/Credentials.php`,
    content: fileText([
      header(ns),
      '',
      auth === 'jwt' && ['use Firebase\\JWT\\JWT;', 'use Firebase\\JWT\\Key;', ''],
      phpDoc(
        auth === 'apiKey'
          ? 'API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time.'
          : 'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected.',
      ),
      'final class Credentials',
      '{',
      '    /** A value of the environment, wherever the framework put it. */',
      '    public static function env(string $name): string',
      '    {',
      '        $value = $_SERVER[$name] ?? $_ENV[$name] ?? getenv($name);',
      "        return is_string($value) ? $value : '';",
      '    }',
      '',
      '    /**',
      '     * Checks who may call: any authenticated caller, or one with one of the roles.',
      '     *',
      '     * @param list<string> $roles',
      '     */',
      auth === 'apiKey'
        ? [
            '    public static function check(?string $key, ?string $authorization, array $roles = []): void',
            '    {',
            "        $keys = array_filter(array_map('trim', explode(',', self::env('API_KEYS'))), static fn (string $item) => $item !== '');",
            '        foreach ($keys as $valid) {',
            "            if ($key !== null && $key !== '' && hash_equals(hash('sha256', $valid), hash('sha256', $key))) {",
            '                // An API key carries no roles: an endpoint for some roles takes any valid key',
            '                return;',
            '            }',
            '        }',
            '        throw new Unauthorized();',
            '    }',
          ]
        : [
            '    public static function check(?string $key, ?string $authorization, array $roles = []): void',
            '    {',
            '        $claims = self::claims($authorization);',
            '        if ($claims === null) {',
            '            throw new Unauthorized();',
            '        }',
            '        $held = isset($claims->roles) && is_array($claims->roles) ? $claims->roles : [];',
            '        if ($roles !== [] && array_intersect($roles, $held) === []) {',
            '            throw new Forbidden();',
            '        }',
            '    }',
            '',
            '    /** The claims of a valid token, or null. */',
            '    private static function claims(?string $authorization): ?object',
            '    {',
            "        $secret = self::env('JWT_SECRET');",
            "        if ($secret === '' || $authorization === null || !str_starts_with($authorization, 'Bearer ')) {",
            '            return null;',
            '        }',
            '        try {',
            "            $claims = JWT::decode(substr($authorization, 7), new Key($secret, 'HS256'));",
            '        } catch (\\Throwable) {',
            '            return null;',
            '        }',
            "        $audience = self::env('JWT_AUDIENCE');",
            "        $issuer = self::env('JWT_ISSUER');",
            '        if (!isset($claims->exp)',
            "            || ($audience !== '' && !in_array($audience, (array) ($claims->aud ?? []), true))",
            "            || ($issuer !== '' && ($claims->iss ?? null) !== $issuer)) {",
            '            return null;',
            '        }',
            '        return $claims;',
            '    }',
          ],
      '}',
    ]),
  }
}

/** The status and title of each error, for the writers' handlers. */
export const PHP_ANSWERS = { ...ANSWERS }
export { ERROR_ANSWERS }

/** The rules of a body, as Body::read takes them. */
export function bodyRules(endpoint: PlanEndpoint, plan: HttpPlan): string {
  const rules = (field: PlanField) =>
    plan.settings.validation === 'rules' && field.rules
      ? Object.entries(field.rules)
          .map(([key, value]) => `, ${php(key)} => ${value}`)
          .join('')
      : ''
  return `[${bodyFields(endpoint, plan)
    .map(
      (field) =>
        `${php(field.name)} => ['kind' => ${field.kind ? php(field.kind) : 'null'}, 'optional' => ${field.optional}${rules(field)}]`,
    )
    .join(', ')}]`
}

/**
 * How a handler reads each argument of the controller's method, from `$request`, the path and the body. When a
 * value of the query may be left out, every argument is passed by name and the missing ones are dropped, so the
 * method's own default applies (`int $page = 1`).
 */
export function argumentsOf(endpoint: PlanEndpoint, plan: HttpPlan, query: (name: string) => string): { reads: Line[]; call: string[] } {
  const reads: Line[] = []
  const values: [string, string][] = []
  if (endpoint.body)
    reads.push(`        $body = Body::read($request->getContent(), ${bodyRules(endpoint, plan)}, ${php(plan.settings.validation)});`)
  for (const value of endpoint.arguments) {
    if (value.in === 'path') {
      values.push([
        value.name,
        value.kind === 'integer'
          ? `Body::int($${value.name})`
          : value.kind === 'number' || value.kind === 'decimal'
            ? `Body::float($${value.name})`
            : `$${value.name}`,
      ])
    } else if (value.in === 'query' && value.page) {
      // A paging value left out is the method's default or a usual one, and a page never goes past its limits
      const page = value.page
      values.push([
        value.name,
        `Body::page(${query(value.name)}, ${page.fallback}, ${page.minimum}${page.maximum === null ? '' : `, ${page.maximum}`})`,
      ])
    } else if (value.in === 'query') {
      const read = query(value.name)
      const missing = value.optional ? 'null' : `throw new BadRequest(${php(`Missing query value: ${value.name}`)})`
      values.push([
        value.name,
        value.kind === 'integer' ? `${read} === null ? ${missing} : Body::int((string) ${read})` : `${read} ?? ${missing}`,
      ])
    } else if (endpoint.body && 'type' in endpoint.body) {
      const type = endpoint.body.type
      values.push([value.name, plan.types.some((item) => item.name === type) ? `Body::make(${type}::class, $body)` : '$body'])
    } else values.push([value.name, `$body[${php(value.name)}] ?? null`])
  }
  const optional = endpoint.arguments.some((value) => value.in === 'query' && value.optional && !value.page)
  if (!optional) return { reads, call: values.map(([, read]) => read) }
  reads.push(
    `        $arguments = array_filter([${values.map(([name, read]) => `${php(name)} => ${read}`).join(', ')}], static fn (mixed $value): bool => $value !== null);`,
  )
  return { reads, call: ['...$arguments'] }
}

/** What a fake operation returns: an empty list, a sample of its kind, or an object made without its constructor. */
export function fakeAnswer(endpoint: PlanEndpoint): string | null {
  const returns = endpoint.returns
  if (returns === 'void' || returns === '') return null
  if (/^\??array$/.test(returns) || returns.startsWith('iterable')) return '[]'
  const scalar: Record<string, unknown> = { int: 1, float: 1.5, string: 'sample', bool: true }
  const bare = returns.replace(/^\?/, '')
  if (bare in scalar) return phpValue(scalar[bare])
  if (bare === 'mixed') return 'null'
  return `(new \\ReflectionClass(${bare}::class))->newInstanceWithoutConstructor()`
}

/** A sample of a value of the path, as text. */
export const pathSample = (kind: string | null) => String(sampleOf(kind))

/** The composer requirements of a framework's layer. */
export function layerRequirements(plan: HttpPlan): Record<string, string> {
  return plan.settings.auth === 'jwt' ? { [JWT_PACKAGE.name]: JWT_PACKAGE.version } : {}
}

/** The doubles of the tests: the fake and the errors made without their constructors. */
export const uninitialized = (name: string) => `(new \\ReflectionClass(${name}::class))->newInstanceWithoutConstructor()`

/** The lines that set the credentials of the tests in the environment. */
export function testEnvironment(plan: HttpPlan, apiKey: string, secret: string): Line[] {
  const set = (name: string, value: string) => [
    `        $_SERVER[${php(name)}] = ${php(value)};`,
    `        $_ENV[${php(name)}] = ${php(value)};`,
    `        putenv(${php(`${name}=${value}`)});`,
  ]
  return lines(plan.settings.auth === 'apiKey' && set('API_KEYS', apiKey), plan.settings.auth === 'jwt' && set('JWT_SECRET', secret))
}

export { lines }
