"""The HTTP layer in Laravel 12+: the routes in `routes/controller2api.php`, one endpoints class per controller that
calls it through an operations interface and answers (decision 14), a middleware for who may call each route, a
guard with the body limit and the security headers, every error answered as a problem detail, a service provider that
binds the operations, and feature tests over a fake (decision 26). Without an application, the minimal Laravel one is
written too (decision 21) (web: core/generate/laravel.ts)."""

from __future__ import annotations

from .php_common import (
    ERROR_ANSWERS,
    PHP_ANSWERS,
    PHP_VERSION,
    arguments_of,
    body_file,
    credentials_file,
    endpoints_class,
    header,
    layer_error_files,
    layer_folder,
    layer_namespace,
    layer_requirements,
    operations_adapter,
    operations_files,
    operations_interface,
    php,
    php_doc,
    source_root,
    uses_for,
)
from .php_tests import php_test_file
from .samples import written_endpoints
from .text import file_text, lines, to_json


def _middleware_of(endpoint: dict, plan: dict) -> str | None:
    if plan["settings"]["auth"] == "none" or endpoint["access"] == "public":
        return None
    return (
        f"ApiAccess::class . {php(':' + ','.join(endpoint['roles']))}"
        if endpoint["access"] == "roles"
        else "ApiAccess::class"
    )


def _handler(endpoint: dict, resource: dict, plan: dict) -> list:
    read = arguments_of(endpoint, plan, lambda name: f"$request->query({php(name)})")
    path = "".join(f", string ${value['name']}" for value in endpoint["arguments"] if value["in"] == "path")
    invoke = f"$this->operations->{endpoint['operation']}({', '.join(read['call'])})"
    return [
        "",
        *php_doc(f"{endpoint['summary']}. Calls {resource['controller']}::{endpoint['operation']}.", "    "),
        f"    public function {endpoint['name']}(Request $request{path}): {'JsonResponse' if endpoint['response'] else 'Response'}",
        "    {",
        endpoint["ownership"]
        and "        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        read["reads"],
        f"        return new JsonResponse({invoke}, {endpoint['status']});"
        if endpoint["response"]
        else [f"        {invoke};", f"        return new Response('', {endpoint['status']});"],
        "    }",
    ]


def _endpoints_file(resource: dict, plan: dict, folder: str, ns: str) -> dict:
    endpoints = written_endpoints(resource["endpoints"])
    handlers = [_handler(endpoint, resource, plan) for endpoint in endpoints]
    code = "\n".join(lines(*handlers))
    body_types = [endpoint["body"]["type"] for endpoint in endpoints if endpoint["body"] and "type" in endpoint["body"]]
    return {
        "path": f"{folder}/{endpoints_class(resource)}.php",
        "content": file_text(
            [
                header(ns),
                "",
                sorted(
                    lines(
                        "new JsonResponse" in code and "use Illuminate\\Http\\JsonResponse;",
                        "use Illuminate\\Http\\Request;",
                        "new Response" in code and "use Illuminate\\Http\\Response;",
                        uses_for(plan, body_types, ns),
                    )
                ),
                "",
                php_doc(
                    f"The HTTP endpoints of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.\nWritten by Controller2API; {resource['controller']} itself knows nothing of HTTP."
                ),
                f"final class {endpoints_class(resource)}",
                "{",
                f"    public function __construct(private readonly {operations_interface(resource)} $operations)",
                "    {",
                "    }",
                handlers,
                "}",
            ]
        ),
    }


def _routes_file(plan: dict, ns: str) -> dict:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]

    def route(resource: dict, endpoint: dict) -> str:
        middleware = _middleware_of(endpoint, plan)
        return f"    Route::{endpoint['method'].lower()}({php(endpoint['fullPath'])}, [{endpoints_class(resource)}::class, {php(endpoint['name'])}]){f'->middleware({middleware})' if middleware else ''};"

    return {
        "path": "routes/controller2api.php",
        "content": file_text(
            [
                "<?php",
                "",
                "// The routes of the HTTP layer, written by Controller2API: load them without a prefix, as openapi.json describes them.",
                "",
                "declare(strict_types=1);",
                "",
                sorted(
                    lines(
                        plan["settings"]["auth"] != "none" and f"use {ns}\\ApiAccess;",
                        [f"use {ns}\\{endpoints_class(resource)};" for resource in written],
                        f"use {ns}\\HttpGuard;",
                        "use Illuminate\\Support\\Facades\\Route;",
                    )
                ),
                "",
                "Route::middleware(HttpGuard::class)->group(function (): void {",
                [
                    route(resource, endpoint)
                    for resource in written
                    for endpoint in written_endpoints(resource["endpoints"])
                ],
                "});",
            ]
        ),
    }


def _access_file(plan: dict, folder: str, ns: str) -> dict | None:
    if plan["settings"]["auth"] == "none":
        return None
    return {
        "path": f"{folder}/ApiAccess.php",
        "content": file_text(
            [
                header(ns),
                "",
                "use Closure;",
                "use Illuminate\\Http\\Request;",
                "use Symfony\\Component\\HttpFoundation\\Response;",
                "",
                php_doc(
                    "Who may call a route: an authenticated caller, or one with one of the roles given to the middleware."
                ),
                "final class ApiAccess",
                "{",
                "    public function handle(Request $request, Closure $next, string ...$roles): Response",
                "    {",
                "        Credentials::check($request->header('X-API-Key'), $request->header('Authorization'), $roles);",
                "        return $next($request);",
                "    }",
                "}",
            ]
        ),
    }


def _guard_file(folder: str, ns: str) -> dict:
    return {
        "path": f"{folder}/HttpGuard.php",
        "content": file_text(
            [
                header(ns),
                "",
                "use Closure;",
                "use Illuminate\\Http\\Request;",
                "use Symfony\\Component\\HttpFoundation\\Response;",
                "",
                php_doc(
                    "Guards every request: refuses a body larger than Body::MAX_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer)."
                ),
                "final class HttpGuard",
                "{",
                "    public function handle(Request $request, Closure $next): Response",
                "    {",
                "        $length = (int) $request->server('CONTENT_LENGTH', '0');",
                "        $response = $length > Body::MAX_BYTES || strlen($request->getContent()) > Body::MAX_BYTES",
                f"            ? ApiErrors::problem(413, {php(PHP_ANSWERS['tooLarge']['title'])}, {php(PHP_ANSWERS['tooLarge']['detail'])})",
                "            : $next($request);",
                "        $response->headers->set('X-Content-Type-Options', 'nosniff');",
                "        $response->headers->set('X-Frame-Options', 'DENY');",
                "        $response->headers->set('Cache-Control', 'no-store');",
                "        $response->headers->set('Referrer-Policy', 'no-referrer');",
                "        // PHP names itself in every answer unless expose_php is off",
                "        $response->headers->remove('X-Powered-By');",
                "        header_remove('X-Powered-By');",
                "        return $response;",
                "    }",
                "}",
            ]
        ),
    }


_UNANSWERED = "self::TITLES[$error->getStatusCode()] ?? 'The request cannot be answered'"


def _errors_file(plan: dict, folder: str, ns: str) -> dict:
    return {
        "path": f"{folder}/ApiErrors.php",
        "content": file_text(
            [
                header(ns),
                "",
                sorted(
                    lines(
                        "use Illuminate\\Foundation\\Configuration\\Exceptions;",
                        "use Illuminate\\Http\\JsonResponse;",
                        "use Symfony\\Component\\HttpKernel\\Exception\\HttpExceptionInterface;",
                        "use Throwable;",
                        uses_for(plan, [error["name"] for error in plan["errors"]], ns),
                    )
                ),
                "",
                php_doc(
                    "Answers every error as a problem detail (RFC 9457), with the status openapi.json describes: the domain errors of\nthe controllers become 404, 409 and 422; anything unexpected is reported and answered without internal details.\nCall ApiErrors::register($exceptions) in withExceptions of bootstrap/app.php."
                ),
                "final class ApiErrors",
                "{",
                "    private const TITLES = [",
                f"        404 => {php(PHP_ANSWERS['notFound']['title'])},",
                f"        405 => {php(PHP_ANSWERS['method']['title'])},",
                f"        413 => {php(PHP_ANSWERS['tooLarge']['title'])},",
                "    ];",
                "",
                "    public static function problem(int $status, string $title, string $detail): JsonResponse",
                "    {",
                "        return new JsonResponse(['title' => $title, 'status' => $status, 'detail' => $detail], $status, ['Content-Type' => 'application/problem+json']);",
                "    }",
                "",
                "    public static function register(Exceptions $exceptions): void",
                "    {",
                bool(plan["errors"])
                and f"        $exceptions->dontReport([{', '.join(f'{error["name"]}::class' for error in plan['errors'])}]);",
                "        $exceptions->dontReport([BadRequest::class, RuleBroken::class, Unauthorized::class, Forbidden::class]);",
                "        $exceptions->render(static fn (Throwable $error) => self::answer($error));",
                "    }",
                "",
                "    public static function answer(Throwable $error): JsonResponse",
                "    {",
                "        return match (true) {",
                [
                    f"            $error instanceof {error['name']} => self::problem({ERROR_ANSWERS[error['kind']]['code']}, {php(ERROR_ANSWERS[error['kind']]['title'])}, $error->getMessage()),"
                    for error in plan["errors"]
                ],
                [
                    f"            // TODO: the controllers throw {error['name']}, but the input does not say its namespace. Import it and answer it with {ERROR_ANSWERS[error['kind']]['code']}."
                    for error in plan["unplacedErrors"]
                ],
                f"            $error instanceof BadRequest => self::problem(400, {php(PHP_ANSWERS['badRequest']['title'])}, $error->getMessage()),",
                f"            $error instanceof RuleBroken => self::problem(422, {php(PHP_ANSWERS['rule']['title'])}, $error->getMessage()),",
                f"            $error instanceof Unauthorized => self::problem(401, {php(PHP_ANSWERS['unauthorized']['title'])}, {php(PHP_ANSWERS['unauthorized']['detail'])}),",
                f"            $error instanceof Forbidden => self::problem(403, {php(PHP_ANSWERS['forbidden']['title'])}, {php(PHP_ANSWERS['forbidden']['detail'])}),",
                f"            $error instanceof HttpExceptionInterface => self::problem($error->getStatusCode(), {_UNANSWERED}, {_UNANSWERED}),",
                f"            default => self::problem(500, {php(PHP_ANSWERS['unexpected']['title'])}, {php(PHP_ANSWERS['unexpected']['detail'])}),",
                "        };",
                "    }",
                "}",
            ]
        ),
    }


def _provider_file(plan: dict, folder: str, ns: str) -> dict:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    return {
        "path": f"{folder}/HttpServiceProvider.php",
        "content": file_text(
            [
                header(ns),
                "",
                "use Illuminate\\Support\\ServiceProvider;",
                "",
                php_doc(
                    "Binds the operations the endpoints call to the controllers. Laravel builds each controller with what its\nconstructor takes: TODO: register those (its services or repositories) if the container cannot build them."
                ),
                "final class HttpServiceProvider extends ServiceProvider",
                "{",
                "    public function register(): void",
                "    {",
                [
                    f"        $this->app->bind({operations_interface(resource)}::class, {operations_adapter(resource)}::class);"
                    for resource in written
                ],
                "    }",
                "}",
            ]
        ),
    }


# The frame of the tests in Laravel: its TestCase, the container's instance and its call()
LARAVEL_TESTS = {
    "path": lambda resource: f"tests/Feature/{endpoints_class(resource)}Test.php",
    "namespace": "Tests\\Feature",
    "base": {"use": "use Tests\\TestCase;", "name": "TestCase"},
    "uses": ["use Illuminate\\Testing\\TestResponse;"],
    "setUp": [],
    "fields": [],
    "register": lambda operations: f"$this->app->instance({operations}::class, $fake);",
    "send": ["        return $this->call($method, $uri, [], [], [], $server, $body);"],
    "response": "TestResponse",
}


def _application_files(plan: dict, ns: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    root = source_root(plan)
    base = ns.split("\\")[0]

    def keep(path: str) -> dict:
        return {"path": f"{path}/.gitignore", "content": "*\n!.gitignore\n"}

    composer = {
        "name": "example/api",
        "description": "REST API of the controllers, written by Controller2API",
        "type": "project",
        "require": {"php": f">={PHP_VERSION}", "laravel/framework": "^12.0 || ^13.0", **layer_requirements(plan)},
        "require-dev": {"phpunit/phpunit": "^11.5 || ^12.0"},
        "autoload": {"psr-4": {f"{base}\\": f"{root}/"}},
        "autoload-dev": {"psr-4": {"Tests\\": "tests/"}},
        "config": {"sort-packages": True},
    }
    return [
        {"path": "composer.json", "content": f"{to_json(composer, 4)}\n"},
        {
            "path": "bootstrap/app.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "// The minimal Laravel application around the HTTP layer, written by Controller2API.",
                    "",
                    "declare(strict_types=1);",
                    "",
                    f"use {ns}\\ApiErrors;",
                    "use Illuminate\\Foundation\\Application;",
                    "use Illuminate\\Foundation\\Configuration\\Exceptions;",
                    "use Illuminate\\Foundation\\Configuration\\Middleware;",
                    "",
                    "return Application::configure(basePath: dirname(__DIR__))",
                    "    ->withRouting(api: __DIR__ . '/../routes/controller2api.php', apiPrefix: '')",
                    "    ->withMiddleware(function (Middleware $middleware): void {",
                    "    })",
                    "    ->withExceptions(function (Exceptions $exceptions): void {",
                    "        ApiErrors::register($exceptions);",
                    "    })",
                    "    ->create();",
                ]
            ),
        },
        {
            "path": "bootstrap/providers.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "declare(strict_types=1);",
                    "",
                    "return [",
                    f"    {ns}\\HttpServiceProvider::class,",
                    "];",
                ]
            ),
        },
        keep("bootstrap/cache"),
        keep("storage/framework/cache"),
        keep("storage/framework/views"),
        keep("storage/logs"),
        {
            "path": "public/index.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "declare(strict_types=1);",
                    "",
                    "use Illuminate\\Http\\Request;",
                    "",
                    "require __DIR__ . '/../vendor/autoload.php';",
                    "",
                    "(require_once __DIR__ . '/../bootstrap/app.php')->handleRequest(Request::capture());",
                ]
            ),
        },
        {
            "path": "artisan",
            "content": file_text(
                [
                    "#!/usr/bin/env php",
                    "<?php",
                    "",
                    "use Symfony\\Component\\Console\\Input\\ArgvInput;",
                    "",
                    "require __DIR__ . '/vendor/autoload.php';",
                    "",
                    "exit((require_once __DIR__ . '/bootstrap/app.php')->handleCommand(new ArgvInput()));",
                ]
            ),
        },
        {
            "path": "tests/TestCase.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "declare(strict_types=1);",
                    "",
                    "namespace Tests;",
                    "",
                    "use Illuminate\\Foundation\\Testing\\TestCase as BaseTestCase;",
                    "",
                    "/** The base of the tests: the application of bootstrap/app.php. */",
                    "abstract class TestCase extends BaseTestCase",
                    "{",
                    "}",
                ]
            ),
        },
        {
            "path": "phpunit.xml",
            "content": file_text(
                [
                    '<?xml version="1.0" encoding="UTF-8"?>',
                    '<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd" bootstrap="vendor/autoload.php" colors="true">',
                    "    <testsuites>",
                    '        <testsuite name="Feature">',
                    "            <directory>tests/Feature</directory>",
                    "        </testsuite>",
                    "    </testsuites>",
                    "    <php>",
                    '        <env name="APP_ENV" value="testing"/>',
                    '        <env name="APP_DEBUG" value="false"/>',
                    '        <env name="CACHE_STORE" value="array"/>',
                    '        <env name="LOG_CHANNEL" value="null"/>',
                    "    </php>",
                    "</phpunit>",
                ]
            ),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Copy it to .env and fill it in. Never commit real values.",
                    "APP_ENV=production",
                    "# Errors never show internal details",
                    "APP_DEBUG=false",
                    auth == "apiKey"
                    and [
                        "",
                        "# Accepted API keys, separated by commas. Use long random values. Without them no request is accepted.",
                        "API_KEYS=",
                    ],
                    auth == "jwt"
                    and [
                        "",
                        "# Secret that signs the tokens of your identity provider (at least 32 bytes). Without it every protected request is rejected.",
                        "JWT_SECRET=",
                        "# Optional: expected audience and issuer of the tokens",
                        "JWT_AUDIENCE=",
                        "JWT_ISSUER=",
                    ],
                ]
            ),
        },
        {"path": ".gitignore", "content": file_text(["/vendor/", ".env", ".phpunit.result.cache", ".phpunit.cache/"])},
    ]


def laravel_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    ns = layer_namespace(plan)
    auth = plan["settings"]["auth"]
    return lines(
        auth == "jwt" and "Dependency: `firebase/php-jwt`.",
        "Load `routes/controller2api.php` without a prefix: in `bootstrap/app.php`, `->withRouting(api: __DIR__ . '/../routes/controller2api.php', apiPrefix: '')`, or require it from your routes.",
        f"In `withExceptions` of `bootstrap/app.php`: `{ns}\\ApiErrors::register($exceptions)`. It answers every error as a problem detail.",
        f"Add `{ns}\\HttpServiceProvider` to `bootstrap/providers.php`.",
        auth == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_laravel(plan: dict) -> list[dict]:
    """Writes the Laravel HTTP layer of a plan."""
    ns = layer_namespace(plan)
    folder = layer_folder(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    access = _access_file(plan, folder, ns)
    credentials = credentials_file(plan, folder, ns)
    files = [
        _routes_file(plan, ns),
        *[
            file
            for resource in written
            for file in [_endpoints_file(resource, plan, folder, ns), *operations_files(resource, plan, folder, ns)]
        ],
        _provider_file(plan, folder, ns),
        _errors_file(plan, folder, ns),
        _guard_file(folder, ns),
        body_file(folder, ns),
        *layer_error_files(folder, ns),
        *([access] if access else []),
        *([credentials] if credentials else []),
        *[php_test_file(resource, plan, ns, LARAVEL_TESTS) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, ns)
    return files
