"""The HTTP layer in Symfony 7.4+: one endpoints class per controller with its routes as attributes, which calls the
controller through an operations interface and answers (decision 14); an #[Access] attribute checked by a subscriber,
a guard with the body limit and the security headers, every error answered as a problem detail; its own service and
route configuration files, and WebTestCase tests over a fake (decision 26). Without an application, the minimal
Symfony one is written too (decision 21) (web: core/generate/symfony.ts)."""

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

_SYMFONY = "^7.4 || ^8.0"


def _access_of(endpoint: dict, plan: dict) -> str | None:
    if plan["settings"]["auth"] == "none":
        return None
    if endpoint["access"] == "public":
        return "#[Access('public')]"
    if endpoint["access"] == "roles":
        return f"#[Access('roles', [{', '.join(php(role) for role in endpoint['roles'])}])]"
    return "#[Access('authenticated')]"


def _handler(endpoint: dict, resource: dict, plan: dict) -> list:
    read = arguments_of(endpoint, plan, lambda name: f"$request->query->get({php(name)})")
    path = "".join(f", string ${value['name']}" for value in endpoint["arguments"] if value["in"] == "path")
    invoke = f"$this->operations->{endpoint['operation']}({', '.join(read['call'])})"
    access = _access_of(endpoint, plan)
    return [
        "",
        *php_doc(f"{endpoint['summary']}. Calls {resource['controller']}::{endpoint['operation']}.", "    "),
        f"    #[Route({php(endpoint['fullPath'])}, name: {php(endpoint['name'])}, methods: [{php(endpoint['method'])}])]",
        bool(access) and f"    {access}",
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
                        "new JsonResponse" in code and "use Symfony\\Component\\HttpFoundation\\JsonResponse;",
                        "use Symfony\\Component\\HttpFoundation\\Request;",
                        "new Response" in code and "use Symfony\\Component\\HttpFoundation\\Response;",
                        "use Symfony\\Component\\HttpKernel\\Attribute\\AsController;",
                        "use Symfony\\Component\\Routing\\Attribute\\Route;",
                        uses_for(plan, body_types, ns),
                    )
                ),
                "",
                php_doc(
                    f"The HTTP endpoints of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.\nWritten by Controller2API; {resource['controller']} itself knows nothing of HTTP."
                ),
                "#[AsController]",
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


def _access_files(plan: dict, folder: str, ns: str) -> list[dict]:
    if plan["settings"]["auth"] == "none":
        return []
    return [
        {
            "path": f"{folder}/Access.php",
            "content": file_text(
                [
                    header(ns),
                    "",
                    php_doc(
                        "Who may call an endpoint: anyone ('public'), any authenticated caller, or the callers with one of the roles."
                    ),
                    "#[\\Attribute(\\Attribute::TARGET_METHOD)]",
                    "final readonly class Access",
                    "{",
                    "    /** @param 'public'|'authenticated'|'roles' $level @param list<string> $roles */",
                    "    public function __construct(public string $level, public array $roles = [])",
                    "    {",
                    "    }",
                    "}",
                ]
            ),
        },
        {
            "path": f"{folder}/ApiAccess.php",
            "content": file_text(
                [
                    header(ns),
                    "",
                    "use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;",
                    "use Symfony\\Component\\HttpKernel\\Event\\ControllerEvent;",
                    "use Symfony\\Component\\HttpKernel\\KernelEvents;",
                    "",
                    php_doc(
                        "Checks the #[Access] of each endpoint before it runs. Endpoints without one are not this layer's, and are left alone."
                    ),
                    "final class ApiAccess implements EventSubscriberInterface",
                    "{",
                    "    public static function getSubscribedEvents(): array",
                    "    {",
                    "        return [KernelEvents::CONTROLLER => 'check'];",
                    "    }",
                    "",
                    "    public function check(ControllerEvent $event): void",
                    "    {",
                    "        foreach ($event->getAttributes(Access::class) as $access) {",
                    "            if ($access->level !== 'public') {",
                    "                $request = $event->getRequest();",
                    "                Credentials::check($request->headers->get('X-API-Key'), $request->headers->get('Authorization'), $access->roles);",
                    "            }",
                    "        }",
                    "    }",
                    "}",
                ]
            ),
        },
    ]


def _guard_file(folder: str, ns: str) -> dict:
    return {
        "path": f"{folder}/HttpGuard.php",
        "content": file_text(
            [
                header(ns),
                "",
                "use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;",
                "use Symfony\\Component\\HttpKernel\\Event\\RequestEvent;",
                "use Symfony\\Component\\HttpKernel\\Event\\ResponseEvent;",
                "use Symfony\\Component\\HttpKernel\\KernelEvents;",
                "",
                php_doc(
                    "Guards every request: refuses a body larger than Body::MAX_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer)."
                ),
                "final class HttpGuard implements EventSubscriberInterface",
                "{",
                "    public static function getSubscribedEvents(): array",
                "    {",
                "        return [KernelEvents::REQUEST => ['limit', 256], KernelEvents::RESPONSE => 'secure'];",
                "    }",
                "",
                "    public function limit(RequestEvent $event): void",
                "    {",
                "        $request = $event->getRequest();",
                "        if ((int) $request->headers->get('Content-Length', '0') > Body::MAX_BYTES || strlen($request->getContent()) > Body::MAX_BYTES) {",
                f"            $event->setResponse(ApiErrors::problem(413, {php(PHP_ANSWERS['tooLarge']['title'])}, {php(PHP_ANSWERS['tooLarge']['detail'])}));",
                "        }",
                "    }",
                "",
                "    public function secure(ResponseEvent $event): void",
                "    {",
                "        $headers = $event->getResponse()->headers;",
                "        $headers->set('X-Content-Type-Options', 'nosniff');",
                "        $headers->set('X-Frame-Options', 'DENY');",
                "        $headers->set('Cache-Control', 'no-store');",
                "        $headers->set('Referrer-Policy', 'no-referrer');",
                "        // PHP names itself in every answer unless expose_php is off",
                "        $headers->remove('X-Powered-By');",
                "        header_remove('X-Powered-By');",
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
                        "use Psr\\Log\\LoggerInterface;",
                        "use Symfony\\Component\\EventDispatcher\\EventSubscriberInterface;",
                        "use Symfony\\Component\\HttpFoundation\\JsonResponse;",
                        "use Symfony\\Component\\HttpKernel\\Event\\ExceptionEvent;",
                        "use Symfony\\Component\\HttpKernel\\Exception\\HttpExceptionInterface;",
                        "use Symfony\\Component\\HttpKernel\\KernelEvents;",
                        "use Throwable;",
                        uses_for(plan, [error["name"] for error in plan["errors"]], ns),
                    )
                ),
                "",
                php_doc(
                    "Answers every error as a problem detail (RFC 9457), with the status openapi.json describes: the domain errors of\nthe controllers become 404, 409 and 422; anything unexpected is logged and answered without internal details."
                ),
                "final class ApiErrors implements EventSubscriberInterface",
                "{",
                "    private const TITLES = [",
                f"        404 => {php(PHP_ANSWERS['notFound']['title'])},",
                f"        405 => {php(PHP_ANSWERS['method']['title'])},",
                f"        413 => {php(PHP_ANSWERS['tooLarge']['title'])},",
                "    ];",
                "",
                "    public function __construct(private readonly ?LoggerInterface $logger = null)",
                "    {",
                "    }",
                "",
                "    public static function getSubscribedEvents(): array",
                "    {",
                "        // Before Symfony's own listener, which would log an expected error (a 404 of the domain) as critical",
                "        return [KernelEvents::EXCEPTION => ['answer', 64]];",
                "    }",
                "",
                "    public static function problem(int $status, string $title, string $detail): JsonResponse",
                "    {",
                "        return new JsonResponse(['title' => $title, 'status' => $status, 'detail' => $detail], $status, ['Content-Type' => 'application/problem+json']);",
                "    }",
                "",
                "    public function answer(ExceptionEvent $event): void",
                "    {",
                "        $event->setResponse($this->problemOf($event->getThrowable()));",
                "    }",
                "",
                "    private function problemOf(Throwable $error): JsonResponse",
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
                "            default => $this->unexpected($error),",
                "        };",
                "    }",
                "",
                "    private function unexpected(Throwable $error): JsonResponse",
                "    {",
                "        $this->logger?->error('Unexpected error', ['exception' => $error]);",
                f"        return self::problem(500, {php(PHP_ANSWERS['unexpected']['title'])}, {php(PHP_ANSWERS['unexpected']['detail'])});",
                "    }",
                "}",
            ]
        ),
    }


def _from_config(folder: str) -> str:
    """The relative path from a config folder to the layer's folder (`config/packages` → `../../src/Http/`)."""
    return f"../../{folder}/"


def _config_files(plan: dict, folder: str, ns: str) -> list[dict]:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    # Classes of the layer that are not services: values, errors and static helpers
    plain = [
        "Body.php",
        "BadRequest.php",
        "RuleBroken.php",
        "Unauthorized.php",
        "Forbidden.php",
        *(["Access.php", "Credentials.php"] if plan["settings"]["auth"] != "none" else []),
    ]

    def service(resource: dict) -> list[str]:
        takes = ", ".join(dependency["type"] for dependency in resource["dependencies"]) or "nothing"
        module = f"{resource['module']}\\" if resource.get("module") else ""
        return [
            f"    {ns}\\{operations_interface(resource)}:",
            f"        alias: {ns}\\{operations_adapter(resource)}",
            "",
            f"    # TODO: {resource['controller']} is built with what its constructor takes ({takes}): register those as services.",
            f"    {module}{resource['controller']}: ~",
            "",
        ]

    return [
        {
            "path": "config/packages/controller2api.yaml",
            "content": file_text(
                [
                    "# The services of the HTTP layer, written by Controller2API.",
                    "services:",
                    "    _defaults:",
                    "        autowire: true",
                    "        autoconfigure: true",
                    "",
                    f"    {ns}\\:",
                    f"        resource: '{_from_config(folder)}'",
                    f"        exclude: '{_from_config(folder)}{{{','.join(plain)}}}'",
                    "",
                    [service(resource) for resource in written],
                    "# In the tests, the operations are fakes the tests set",
                    "when@test:",
                    "    services:",
                    [
                        [
                            f"        {ns}\\{operations_interface(resource)}:",
                            "            synthetic: true",
                            "            public: true",
                        ]
                        for resource in written
                    ],
                ]
            ),
        },
        {
            "path": "config/routes/controller2api.yaml",
            "content": file_text(
                [
                    "# The routes of the HTTP layer, written by Controller2API, as openapi.json describes them: without a prefix.",
                    "controller2api:",
                    f"    resource: '{_from_config(folder)}'",
                    "    type: attribute",
                ]
            ),
        },
    ]


SYMFONY_TESTS = {
    "path": lambda resource: f"tests/Http/{endpoints_class(resource)}Test.php",
    "namespace": "Tests\\Http",
    "base": {"use": "use Symfony\\Bundle\\FrameworkBundle\\Test\\WebTestCase;", "name": "WebTestCase"},
    "uses": [
        "use Symfony\\Bundle\\FrameworkBundle\\KernelBrowser;",
        "use Symfony\\Component\\HttpFoundation\\Response;",
    ],
    "setUp": ["        $this->client = static::createClient();"],
    "fields": ["    private KernelBrowser $client;"],
    "register": lambda operations: f"static::getContainer()->set({operations}::class, $fake);",
    "send": [
        "        $this->client->request($method, $uri, [], [], $server, $body);",
        "        return $this->client->getResponse();",
    ],
    "response": "Response",
}


def _application_files(plan: dict, ns: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    base = ns.split("\\")[0]
    root = source_root(plan)
    composer = {
        "name": "example/api",
        "description": "REST API of the controllers, written by Controller2API",
        "type": "project",
        "require": {
            "php": f">={PHP_VERSION}",
            **layer_requirements(plan),
            "symfony/framework-bundle": _SYMFONY,
            "symfony/runtime": _SYMFONY,
            "symfony/yaml": _SYMFONY,
        },
        "require-dev": {"phpunit/phpunit": "^11.5 || ^12.0", "symfony/browser-kit": _SYMFONY},
        "autoload": {"psr-4": {f"{base}\\": f"{root}/"}},
        "autoload-dev": {"psr-4": {"Tests\\": "tests/"}},
        "config": {"sort-packages": True, "allow-plugins": {"symfony/runtime": True}},
    }
    return [
        {"path": "composer.json", "content": f"{to_json(composer, 4)}\n"},
        {
            "path": f"{root}/Kernel.php",
            "content": file_text(
                [
                    header(base),
                    "",
                    "use Symfony\\Bundle\\FrameworkBundle\\Kernel\\MicroKernelTrait;",
                    "use Symfony\\Component\\HttpKernel\\Kernel as BaseKernel;",
                    "",
                    php_doc("The minimal Symfony application around the HTTP layer, written by Controller2API."),
                    "final class Kernel extends BaseKernel",
                    "{",
                    "    use MicroKernelTrait;",
                    "}",
                ]
            ),
        },
        {
            "path": "config/bundles.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "declare(strict_types=1);",
                    "",
                    "return [",
                    "    Symfony\\Bundle\\FrameworkBundle\\FrameworkBundle::class => ['all' => true],",
                    "];",
                ]
            ),
        },
        {
            "path": "config/packages/framework.yaml",
            "content": file_text(
                [
                    "framework:",
                    "    secret: '%env(default::APP_SECRET)%'",
                    "    http_method_override: false",
                    "    handle_all_throwables: true",
                    "",
                    "when@test:",
                    "    framework:",
                    "        test: true",
                ]
            ),
        },
        {
            "path": "public/index.php",
            "content": file_text(
                [
                    "<?php",
                    "",
                    "declare(strict_types=1);",
                    "",
                    f"use {base}\\Kernel;",
                    "",
                    "require_once dirname(__DIR__) . '/vendor/autoload_runtime.php';",
                    "",
                    "return static fn (array $context) => new Kernel($context['APP_ENV'], (bool) $context['APP_DEBUG']);",
                ]
            ),
        },
        {
            "path": "tests/bootstrap.php",
            "content": file_text(
                ["<?php", "", "declare(strict_types=1);", "", "require dirname(__DIR__) . '/vendor/autoload.php';"]
            ),
        },
        {
            "path": "phpunit.xml",
            "content": file_text(
                [
                    '<?xml version="1.0" encoding="UTF-8"?>',
                    '<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd" bootstrap="tests/bootstrap.php" colors="true">',
                    "    <testsuites>",
                    '        <testsuite name="Http">',
                    "            <directory>tests/Http</directory>",
                    "        </testsuite>",
                    "    </testsuites>",
                    "    <php>",
                    '        <server name="APP_ENV" value="test" force="true"/>',
                    '        <server name="APP_DEBUG" value="0" force="true"/>',
                    f'        <server name="KERNEL_CLASS" value="{base}\\Kernel"/>',
                    "    </php>",
                    "</phpunit>",
                ]
            ),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
                    "APP_ENV=prod",
                    "# Errors never show internal details",
                    "APP_DEBUG=0",
                    "APP_SECRET=",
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
        {"path": ".gitignore", "content": file_text(["/vendor/", "/var/", ".env", ".phpunit.cache/"])},
    ]


def symfony_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    auth = plan["settings"]["auth"]
    return lines(
        auth == "jwt" and "Dependency: `firebase/php-jwt`; for the tests, `symfony/browser-kit`.",
        auth != "jwt" and "For the tests: `symfony/browser-kit`.",
        "`config/packages/controller2api.yaml` and `config/routes/controller2api.yaml` load the layer as they are: keep them beside your own configuration.",
        "Register what each controller takes (its services or repositories) as services, where the configuration says `TODO`.",
        auth == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_symfony(plan: dict) -> list[dict]:
    """Writes the Symfony HTTP layer of a plan."""
    ns = layer_namespace(plan)
    folder = layer_folder(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    credentials = credentials_file(plan, folder, ns)
    files = [
        *_config_files(plan, folder, ns),
        *[
            file
            for resource in written
            for file in [_endpoints_file(resource, plan, folder, ns), *operations_files(resource, plan, folder, ns)]
        ],
        _errors_file(plan, folder, ns),
        _guard_file(folder, ns),
        body_file(folder, ns),
        *layer_error_files(folder, ns),
        *_access_files(plan, folder, ns),
        *([credentials] if credentials else []),
        *[php_test_file(resource, plan, ns, SYMFONY_TESTS) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, ns)
    return files
