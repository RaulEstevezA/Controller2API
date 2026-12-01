"""What the PHP writers (Laravel, Symfony) share, framework-free: where the layer goes and its namespace, the
operations interface the endpoints call (the controllers are final, so the tests stand a fake in for the interface),
the reading and checking of a JSON body, the credentials (an API key, or a JWT with firebase/php-jwt), the errors the
layer raises, and the samples of the tests (web: core/generate/phpCommon.ts)."""

from __future__ import annotations

import re

from .samples import ANSWERS, ERROR_ANSWERS, MAX_BODY_BYTES, body_fields, upper_first, written_endpoints
from .text import file_text, js_number, js_string, lines, sample_of

PHP_VERSION = "8.4"
JWT_PACKAGE = {"name": "firebase/php-jwt", "version": "^6.11 || ^7.0"}

# The status and title of each answer, for the writers' handlers
PHP_ANSWERS = ANSWERS

__all__ = ["ERROR_ANSWERS", "PHP_ANSWERS"]


def php(text: str) -> str:
    """A PHP string literal."""
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'") + "'"


def php_value(value) -> str:
    """A PHP literal of a JSON value."""
    if value is None:
        return "null"
    if isinstance(value, str):
        return php(value)
    if isinstance(value, (bool, int, float)):
        return js_number(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(php_value(item) for item in value) + "]"
    return "[" + ", ".join(f"{php(key)} => {php_value(item)}" for key, item in value.items()) + "]"


def php_doc(text: str, indent: str = "") -> list[str]:
    body = text.split("\n")
    if len(body) == 1:
        return [f"{indent}/** {body[0]} */"]
    return [f"{indent}/**", *(f"{indent} * {line}" for line in body), f"{indent} */"]


def header(ns: str) -> list[str]:
    return ["<?php", "", "declare(strict_types=1);", "", f"namespace {ns};"]


def _first_controller(plan: dict) -> str:
    return plan["resources"][0]["controller"] if plan["resources"] else ""


def layer_namespace(plan: dict) -> str:
    """The namespace of the layer, beside the controllers' (`App\\Controller` → `App\\Http`)."""
    first = plan["resources"][0] if plan["resources"] else None
    controllers = (first and first.get("module")) or plan["modules"].get(_first_controller(plan)) or "App\\Controller"
    parts = controllers.split("\\")
    return "\\".join([*parts[:-1], "Http"]) if len(parts) > 1 else f"{controllers}\\Http"


def layer_folder(plan: dict) -> str:
    """The folder of the layer, beside the controllers' (`src/Controller/BookController.php` → `src/Http`)."""
    file = (plan["locations"].get(_first_controller(plan)) or {}).get("file")
    if not file:
        return "src/Http"
    parts = file.split("/")[:-1]
    return "/".join([*parts[:-1], "Http"]) or "Http"


def source_root(plan: dict) -> str:
    """The folder the root namespace maps to (`src` for `App\\` in `src/Controller/…`), for the minimal application."""
    return "/".join(layer_folder(plan).split("/")[:-1]) or "src"


def uses_for(plan: dict, names, own: str) -> list[str]:
    """The `use` lines a file needs for names of the input outside its namespace."""
    found: set[str] = set()
    for text in names:
        for name in re.findall(r"[A-Za-z_]\w*", text or "", re.ASCII):
            module = plan["modules"].get(name)
            if module and module != own:
                found.add(f"{module}\\{name}")
    return [f"use {name};" for name in sorted(found)]


def operations_interface(resource: dict) -> str:
    return f"{upper_first(resource['resource'])}Operations"


def operations_adapter(resource: dict) -> str:
    return f"Controller{upper_first(resource['resource'])}Operations"


def endpoints_class(resource: dict) -> str:
    return f"{upper_first(resource['resource'])}Endpoints"


def operations_of(resource: dict) -> list[dict]:
    """The distinct operations of a resource's written endpoints, in order."""
    seen: set[str] = set()
    result = []
    for endpoint in written_endpoints(resource["endpoints"]):
        if endpoint["operation"] not in seen:
            seen.add(endpoint["operation"])
            result.append(endpoint)
    return result


def _php_type(type_: str | None) -> str:
    return type_ if type_ is not None else "mixed"


def php_signature(endpoint: dict) -> str:
    parameters = [
        f"{_php_type(value.get('type'))} ${value['name']}{f' = {value["default"]}' if 'default' in value else ''}"
        for value in endpoint["arguments"]
    ]
    return f"public function {endpoint['operation']}({', '.join(parameters)}): {endpoint['returns'] or 'mixed'}"


def operations_files(resource: dict, plan: dict, folder: str, ns: str) -> list[dict]:
    """The interface of the operations of a resource and its adapter over the controller."""
    operations = operations_of(resource)
    types = [
        text
        for endpoint in operations
        for text in [endpoint["returns"], *((value.get("type") or "") for value in endpoint["arguments"])]
    ]
    return [
        {
            "path": f"{folder}/{operations_interface(resource)}.php",
            "content": file_text(
                [
                    header(ns),
                    "",
                    uses_for(plan, types, ns),
                    "",
                    php_doc(
                        f"What the endpoints of {resource['resource']} call: the operations of {resource['controller']}, so the tests can stand a fake in for it."
                    ),
                    f"interface {operations_interface(resource)}",
                    "{",
                    [
                        [
                            index > 0 and "",
                            php_doc(f"{endpoint['summary']}.", "    "),
                            f"    {php_signature(endpoint)};",
                        ]
                        for index, endpoint in enumerate(operations)
                    ],
                    "}",
                ]
            ),
        },
        {
            "path": f"{folder}/{operations_adapter(resource)}.php",
            "content": file_text(
                [
                    header(ns),
                    "",
                    uses_for(plan, [resource["controller"], *types], ns),
                    "",
                    php_doc(
                        f"The operations of {resource['resource']}, each one calling {resource['controller']} as it is."
                    ),
                    f"final class {operations_adapter(resource)} implements {operations_interface(resource)}",
                    "{",
                    f"    public function __construct(private readonly {resource['controller']} $controller)",
                    "    {",
                    "    }",
                    [
                        [
                            "",
                            f"    {php_signature(endpoint)}",
                            "    {",
                            f"        {'' if endpoint['returns'] == 'void' else 'return '}$this->controller->{endpoint['operation']}({', '.join(f'${value["name"]}' for value in endpoint['arguments'])});",
                            "    }",
                        ]
                        for endpoint in operations
                    ],
                    "}",
                ]
            ),
        },
    ]


def layer_error_files(folder: str, ns: str) -> list[dict]:
    """The errors the layer raises itself, one file each."""

    def error(name: str, doc: str) -> dict:
        return {
            "path": f"{folder}/{name}.php",
            "content": file_text(
                [header(ns), "", php_doc(doc), f"final class {name} extends \\RuntimeException", "{", "}"]
            ),
        }

    return [
        error("BadRequest", "A request the API refuses before calling the controller: answered as 400."),
        error("Unauthorized", "A request without valid credentials: answered as 401."),
        error("Forbidden", "A request whose credentials do not allow it: answered as 403."),
        error(
            "RuleBroken",
            "A body whose values break a rule of its type (a length, a range, an e-mail): answered as 422.",
        ),
    ]


def body_file(folder: str, ns: str) -> dict:
    """The reading and checking of what a request carries, framework-free."""
    return {
        "path": f"{folder}/Body.php",
        "content": file_text(
            [
                header(ns),
                "",
                php_doc(
                    "Checks of what a request carries, before the controller gets it: each field of a JSON body in its kind, no field\nthe body's type does not have, and the values of the path. A failed check is a BadRequest (400)."
                ),
                "final class Body",
                "{",
                f"    public const MAX_BYTES = {MAX_BODY_BYTES};",
                "",
                "    /**",
                "     * The body, read and checked against its rules.",
                "     *",
                "     * @param array<string, array<string, mixed>> $rules",
                "     * @param 'http'|'rules'|'none' $level",
                "     * @return array<string, mixed>",
                "     */",
                "    public static function read(string $content, array $rules, string $level): array",
                "    {",
                "        if (!str_starts_with(ltrim($content), '{')) {",
                "            throw new BadRequest('The body must be a JSON object');",
                "        }",
                "        try {",
                "            $values = json_decode($content, true, 512, JSON_THROW_ON_ERROR);",
                "        } catch (\\JsonException) {",
                "            throw new BadRequest('The body is not valid JSON');",
                "        }",
                "        if ($level === 'none') {",
                "            return array_intersect_key($values, $rules);",
                "        }",
                "        foreach (array_keys($values) as $name) {",
                "            if (!array_key_exists($name, $rules)) {",
                '                throw new BadRequest("Unknown field: {$name}");',
                "            }",
                "        }",
                "        foreach ($rules as $name => $rule) {",
                "            $value = $values[$name] ?? null;",
                "            if ($value === null) {",
                "                if (!$rule['optional']) {",
                '                    throw new BadRequest("Missing field: {$name}");',
                "                }",
                "            } elseif ($rule['kind'] !== null && !self::isOfKind($value, $rule['kind'])) {",
                '                throw new BadRequest("Wrong type: {$name}");',
                "            } elseif (!self::keepsRules($value, $rule)) {",
                '                throw new RuleBroken("A rule of {$name} is broken");',
                "            }",
                "        }",
                "        return $values;",
                "    }",
                "",
                "    /**",
                "     * Whether a value keeps the rules of its field: lengths, range, e-mail.",
                "     *",
                "     * @param array<string, mixed> $rule",
                "     */",
                "    private static function keepsRules(mixed $value, array $rule): bool",
                "    {",
                "        if (is_string($value)) {",
                "            $length = mb_strlen($value);",
                "            if ((isset($rule['minLength']) && $length < $rule['minLength']) || (isset($rule['maxLength']) && $length > $rule['maxLength'])) {",
                "                return false;",
                "            }",
                "            if (!empty($rule['email']) && filter_var($value, FILTER_VALIDATE_EMAIL) === false) {",
                "                return false;",
                "            }",
                "        }",
                "        if (is_int($value) || is_float($value)) {",
                "            if ((isset($rule['minimum']) && $value < $rule['minimum']) || (isset($rule['maximum']) && $value > $rule['maximum'])) {",
                "                return false;",
                "            }",
                "        }",
                "        return true;",
                "    }",
                "",
                "    /** An integer of the path. */",
                "    public static function int(string $text): int",
                "    {",
                "        if (preg_match('/^-?\\d+$/', $text) !== 1) {",
                "            throw new BadRequest('A value of the path is not a number');",
                "        }",
                "        return (int) $text;",
                "    }",
                "",
                "    /**",
                "     * An object of a type of the input from the values of a body, each one given to the constructor parameter of its",
                "     * name: one left out takes the parameter's default, or null when it may be null; dates, backed enums and Patch are read",
                "     * into their class.",
                "     *",
                "     * @template T of object",
                "     * @param class-string<T> $type",
                "     * @param array<string, mixed> $values",
                "     * @return T",
                "     */",
                "    public static function make(string $type, array $values): object",
                "    {",
                "        // An Eloquent model takes its attributes, not arguments of its constructor",
                "        if (is_subclass_of($type, 'Illuminate\\\\Database\\\\Eloquent\\\\Model')) {",
                "            return (new $type())->forceFill($values);",
                "        }",
                "        $constructor = (new \\ReflectionClass($type))->getConstructor();",
                "        if ($constructor === null) {",
                "            return new $type();",
                "        }",
                "        $arguments = [];",
                "        foreach ($constructor->getParameters() as $parameter) {",
                "            $name = $parameter->getName();",
                "            if (array_key_exists($name, $values)) {",
                "                $arguments[$name] = self::asParameter($parameter, $values[$name]);",
                "            } elseif ($parameter->isDefaultValueAvailable()) {",
                "                continue;",
                "            } elseif ($parameter->allowsNull()) {",
                "                $arguments[$name] = null;",
                "            } else {",
                '                throw new BadRequest("Missing field: {$name}");',
                "            }",
                "        }",
                "        return new $type(...$arguments);",
                "    }",
                "",
                "    /** A value of a body in the class its parameter takes: a date, a backed enum, or as it is. */",
                "    private static function asParameter(\\ReflectionParameter $parameter, mixed $value): mixed",
                "    {",
                "        $type = $parameter->getType();",
                "        // DB2CRUD's field of an update: a field that comes, even as null, is Patch::of(its value)",
                "        if ($type instanceof \\ReflectionNamedType && !$type->isBuiltin() && method_exists($type->getName(), 'of')",
                "            && (new \\ReflectionClass($type->getName()))->getShortName() === 'Patch') {",
                "            return $type->getName()::of($value);",
                "        }",
                "        if ($value === null || !$type instanceof \\ReflectionNamedType || $type->isBuiltin()) {",
                "            return $value;",
                "        }",
                "        $class = $type->getName();",
                "        if (is_string($value) && is_a($class, \\DateTimeInterface::class, true)) {",
                "            try {",
                "                return $class === \\DateTimeInterface::class ? new \\DateTimeImmutable($value) : new $class($value);",
                "            } catch (\\Exception) {",
                '                throw new BadRequest("Not a date: {$parameter->getName()}");',
                "            }",
                "        }",
                "        if ((is_string($value) || is_int($value)) && is_subclass_of($class, \\BackedEnum::class)) {",
                '            return $class::tryFrom($value) ?? throw new BadRequest("Not one of its values: {$parameter->getName()}");',
                "        }",
                "        return $value;",
                "    }",
                "",
                "    /** A value of the query that pages a list: the fallback when it is left out, and never past its limits. */",
                "    public static function page(mixed $text, int $fallback, int $minimum, ?int $maximum = null): int",
                "    {",
                "        if ($text === null) {",
                "            return $fallback;",
                "        }",
                "        if (!is_string($text) || preg_match('/^-?\\d+$/', $text) !== 1) {",
                "            throw new BadRequest('A value of the query is not a number');",
                "        }",
                "        $value = max((int) $text, $minimum);",
                "        return $maximum === null ? $value : min($value, $maximum);",
                "    }",
                "",
                "    /** A number of the path. */",
                "    public static function float(string $text): float",
                "    {",
                "        if (!is_numeric($text)) {",
                "            throw new BadRequest('A value of the path is not a number');",
                "        }",
                "        return (float) $text;",
                "    }",
                "",
                "    private static function isOfKind(mixed $value, string $kind): bool",
                "    {",
                "        return match ($kind) {",
                "            'string' => is_string($value),",
                "            'integer' => is_int($value),",
                "            'number', 'decimal' => is_int($value) || is_float($value),",
                "            'boolean' => is_bool($value),",
                "            'date' => is_string($value) && preg_match('/^\\d{4}-\\d{2}-\\d{2}$/', $value) === 1,",
                "            'datetime' => is_string($value) && strtotime($value) !== false,",
                "            'uuid' => is_string($value) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $value) === 1,",
                "            'array' => is_array($value) && array_is_list($value),",
                "            'object' => is_array($value) && ($value === [] || !array_is_list($value)),",
                "            default => true,",
                "        };",
                "    }",
                "}",
            ]
        ),
    }


def credentials_file(plan: dict, folder: str, ns: str) -> dict | None:
    """The check of the credentials of a request, framework-free; None without authentication."""
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    api_key = [
        "    public static function check(?string $key, ?string $authorization, array $roles = []): void",
        "    {",
        "        $keys = array_filter(array_map('trim', explode(',', self::env('API_KEYS'))), static fn (string $item) => $item !== '');",
        "        foreach ($keys as $valid) {",
        "            if ($key !== null && $key !== '' && hash_equals(hash('sha256', $valid), hash('sha256', $key))) {",
        "                // An API key carries no roles: an endpoint for some roles takes any valid key",
        "                return;",
        "            }",
        "        }",
        "        throw new Unauthorized();",
        "    }",
    ]
    jwt = [
        "    public static function check(?string $key, ?string $authorization, array $roles = []): void",
        "    {",
        "        $claims = self::claims($authorization);",
        "        if ($claims === null) {",
        "            throw new Unauthorized();",
        "        }",
        "        $held = isset($claims->roles) && is_array($claims->roles) ? $claims->roles : [];",
        "        if ($roles !== [] && array_intersect($roles, $held) === []) {",
        "            throw new Forbidden();",
        "        }",
        "    }",
        "",
        "    /** The claims of a valid token, or null. */",
        "    private static function claims(?string $authorization): ?object",
        "    {",
        "        $secret = self::env('JWT_SECRET');",
        "        if ($secret === '' || $authorization === null || !str_starts_with($authorization, 'Bearer ')) {",
        "            return null;",
        "        }",
        "        try {",
        "            $claims = JWT::decode(substr($authorization, 7), new Key($secret, 'HS256'));",
        "        } catch (\\Throwable) {",
        "            return null;",
        "        }",
        "        $audience = self::env('JWT_AUDIENCE');",
        "        $issuer = self::env('JWT_ISSUER');",
        "        if (!isset($claims->exp)",
        "            || ($audience !== '' && !in_array($audience, (array) ($claims->aud ?? []), true))",
        "            || ($issuer !== '' && ($claims->iss ?? null) !== $issuer)) {",
        "            return null;",
        "        }",
        "        return $claims;",
        "    }",
    ]
    return {
        "path": f"{folder}/Credentials.php",
        "content": file_text(
            [
                header(ns),
                "",
                auth == "jwt" and ["use Firebase\\JWT\\JWT;", "use Firebase\\JWT\\Key;", ""],
                php_doc(
                    "API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time."
                    if auth == "apiKey"
                    else 'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected.'
                ),
                "final class Credentials",
                "{",
                "    /** A value of the environment, wherever the framework put it. */",
                "    public static function env(string $name): string",
                "    {",
                "        $value = $_SERVER[$name] ?? $_ENV[$name] ?? getenv($name);",
                "        return is_string($value) ? $value : '';",
                "    }",
                "",
                "    /**",
                "     * Checks who may call: any authenticated caller, or one with one of the roles.",
                "     *",
                "     * @param list<string> $roles",
                "     */",
                api_key if auth == "apiKey" else jwt,
                "}",
            ]
        ),
    }


def body_rules(endpoint: dict, plan: dict) -> str:
    """The rules of a body, as Body::read takes them."""

    def rules(field: dict) -> str:
        if plan["settings"]["validation"] != "rules" or not field.get("rules"):
            return ""
        return "".join(f", {php(key)} => {js_string(value)}" for key, value in field["rules"].items())

    def entry(field: dict) -> str:
        kind = php(field["kind"]) if field["kind"] else "null"
        optional = "true" if field["optional"] else "false"
        return f"{php(field['name'])} => ['kind' => {kind}, 'optional' => {optional}{rules(field)}]"

    return f"[{', '.join(entry(field) for field in body_fields(endpoint, plan))}]"


def arguments_of(endpoint: dict, plan: dict, query) -> dict:
    """How a handler reads each argument of the controller's method, from `$request`, the path and the body. When a
    value of the query may be left out, every argument is passed by name and the missing ones are dropped, so the
    method's own default applies (`int $page = 1`)."""
    reads: list = []
    values: list[tuple[str, str]] = []
    body = endpoint["body"]
    if body:
        reads.append(
            f"        $body = Body::read($request->getContent(), {body_rules(endpoint, plan)}, {php(plan['settings']['validation'])});"
        )
    for value in endpoint["arguments"]:
        name = value["name"]
        if value["in"] == "path":
            if value["kind"] == "integer":
                read = f"Body::int(${name})"
            elif value["kind"] in ("number", "decimal"):
                read = f"Body::float(${name})"
            else:
                read = f"${name}"
            values.append((name, read))
        elif value["in"] == "query" and value.get("page"):
            # A paging value left out is the method's default or a usual one, and a page never goes past its limits
            page = value["page"]
            maximum = "" if page["maximum"] is None else f", {page['maximum']}"
            values.append((name, f"Body::page({query(name)}, {page['fallback']}, {page['minimum']}{maximum})"))
        elif value["in"] == "query":
            read = query(name)
            missing = "null" if value["optional"] else f"throw new BadRequest({php(f'Missing query value: {name}')})"
            values.append(
                (
                    name,
                    f"{read} === null ? {missing} : Body::int((string) {read})"
                    if value["kind"] == "integer"
                    else f"{read} ?? {missing}",
                )
            )
        elif body and "type" in body:
            type_ = body["type"]
            values.append(
                (
                    name,
                    f"Body::make({type_}::class, $body)"
                    if any(item["name"] == type_ for item in plan["types"])
                    else "$body",
                )
            )
        else:
            values.append((name, f"$body[{php(name)}] ?? null"))
    optional = any(
        value["in"] == "query" and value["optional"] and not value.get("page") for value in endpoint["arguments"]
    )
    if not optional:
        return {"reads": reads, "call": [read for _, read in values]}
    reads.append(
        f"        $arguments = array_filter([{', '.join(f'{php(name)} => {read}' for name, read in values)}], static fn (mixed $value): bool => $value !== null);"
    )
    return {"reads": reads, "call": ["...$arguments"]}


def fake_answer(endpoint: dict) -> str | None:
    """What a fake operation returns: an empty list, a sample of its kind, or an object made without its constructor."""
    returns = endpoint["returns"] or ""
    if returns in ("void", ""):
        return None
    if re.match(r"^\??array$", returns) or returns.startswith("iterable"):
        return "[]"
    scalar = {"int": 1, "float": 1.5, "string": "sample", "bool": True}
    bare = re.sub(r"^\?", "", returns)
    if bare in scalar:
        return php_value(scalar[bare])
    if bare == "mixed":
        return "null"
    return f"(new \\ReflectionClass({bare}::class))->newInstanceWithoutConstructor()"


def layer_requirements(plan: dict) -> dict:
    """The composer requirements of a framework's layer."""
    return {JWT_PACKAGE["name"]: JWT_PACKAGE["version"]} if plan["settings"]["auth"] == "jwt" else {}


def uninitialized(name: str) -> str:
    """An object of a class made without its constructor, for the doubles of the tests."""
    return f"(new \\ReflectionClass({name}::class))->newInstanceWithoutConstructor()"


def test_environment(plan: dict, api_key: str, secret: str) -> list[str]:
    """The lines that set the credentials of the tests in the environment."""

    def set_(name: str, value: str) -> list[str]:
        return [
            f"        $_SERVER[{php(name)}] = {php(value)};",
            f"        $_ENV[{php(name)}] = {php(value)};",
            f"        putenv({php(f'{name}={value}')});",
        ]

    auth = plan["settings"]["auth"]
    return lines(auth == "apiKey" and set_("API_KEYS", api_key), auth == "jwt" and set_("JWT_SECRET", secret))


def path_sample(kind: str | None) -> str:
    """A sample of a value of the path, as text."""
    return js_string(sample_of(kind))
