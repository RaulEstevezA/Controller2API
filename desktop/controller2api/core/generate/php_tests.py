"""The tests of a PHP layer, the same for Laravel and Symfony (decision 26): each endpoint over a fake of its
operations, with each status, each domain error, the body checks and who may call it. Each framework gives only its
frame: the base class, how the fake replaces the real operations, and how a request is sent
(web: core/generate/phpTests.ts).

A frame is a dict: `path(resource)`, `namespace`, `base` ({use, name}), `uses`, `setUp`, `fields`,
`register(operations)`, `send` and `response`."""

from __future__ import annotations

from .php_common import (
    ERROR_ANSWERS,
    endpoints_class,
    fake_answer,
    operations_interface,
    operations_of,
    php,
    php_doc,
    test_environment,
    uninitialized,
    uses_for,
)
from .samples import (
    TEST_API_KEY,
    TEST_JWT_SECRET,
    broken_field,
    page_check,
    sample_body,
    sample_url,
    upper_first,
    written_endpoints,
)
from .text import file_text, lines, to_json


def _assert_status(code: int) -> str:
    return f"        $this->assertSame({code}, $response->getStatusCode());"


def _test_methods(resource: dict, plan: dict) -> list:
    """The test methods of a resource."""
    auth = plan["settings"]["auth"]
    validation = plan["settings"]["validation"]
    endpoints = written_endpoints(resource["endpoints"])
    tests: list = []

    def send(endpoint: dict, credentials: str, body: str | None) -> str:
        return f"        $response = $this->send({php(endpoint['method'])}, {php(sample_url(endpoint))}, {body if body is not None else 'null'}, {credentials});"

    def as_json(value) -> str:
        return php(to_json(value))

    def test(name: str, body: list) -> list:
        return ["", f"    public function test{name}(): void", "    {", body, "    }"]

    for endpoint in endpoints:
        body = as_json(sample_body(endpoint, plan)) if endpoint["body"] else None
        credentials = "[]" if endpoint["access"] == "public" else "self::credentials()"
        name = upper_first(endpoint["name"])
        answer = fake_answer(endpoint)
        never = f"        $this->checkedFake()->expects($this->never())->method({php(endpoint['operation'])});"
        tests.append(
            test(
                f"{name}Answers{endpoint['status']}",
                [
                    f"        $this->checkedFake()->expects($this->once())->method({php(endpoint['operation'])}){f'->willReturn({answer})' if answer else ''};",
                    send(endpoint, credentials, body),
                    _assert_status(endpoint["status"]),
                ],
            )
        )
        page = page_check(endpoint)
        if page:
            returned = f"->willReturn({answer})" if answer else ""
            expected = ", ".join(str(item) for item in page["expected"])
            tests.append(
                test(
                    f"{name}KeepsAPageWithinItsLimits",
                    [
                        f"        $this->checkedFake()->expects($this->once())->method({php(endpoint['operation'])})->with({expected}){returned};",
                        f"        $response = $this->send({php(endpoint['method'])}, {php(page['url'])}, null, {credentials});",
                        _assert_status(endpoint["status"]),
                    ],
                )
            )
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            code = ERROR_ANSWERS[error["kind"]]["code"]
            tests.append(
                test(
                    f"{name}Answers{code}On{error['name']}",
                    [
                        f"        $this->fake()->method({php(endpoint['operation'])})->willThrowException({uninitialized(error['name'])});",
                        send(endpoint, credentials, body),
                        _assert_status(code),
                        "        $this->assertSame('application/problem+json', $response->headers->get('Content-Type'));",
                    ],
                )
            )
        if endpoint["body"] and validation != "none":
            tests.append(
                test(
                    f"{name}RejectsAnUnknownField",
                    [
                        never,
                        send(endpoint, credentials, as_json({**sample_body(endpoint, plan), "unknownField": True})),
                        _assert_status(400),
                    ],
                )
            )
        broken = broken_field(endpoint, plan) if validation == "rules" else None
        if broken:
            tests.append(
                test(
                    f"{name}RejectsAValueThatBreaksARule",
                    [
                        never,
                        send(
                            endpoint,
                            credentials,
                            as_json({**sample_body(endpoint, plan), broken["name"]: broken["value"]}),
                        ),
                        _assert_status(422),
                    ],
                )
            )
        if endpoint["body"]:
            tests.append(
                test(
                    f"{name}RejectsMalformedJson",
                    ["        $this->fake();", send(endpoint, credentials, php('{"unclosed": ')), _assert_status(400)],
                )
            )
            tests.append(
                test(
                    f"{name}RejectsATooLargeBody",
                    [
                        "        $this->fake();",
                        send(endpoint, credentials, "'\"' . str_repeat('a', Body::MAX_BYTES) . '\"'"),
                        _assert_status(413),
                    ],
                )
            )
        if endpoint["access"] != "public":
            tests.append(test(f"{name}NeedsCredentials", [never, send(endpoint, "[]", body), _assert_status(401)]))
        if endpoint["access"] != "public" and auth == "apiKey":
            tests.append(
                test(
                    f"{name}RejectsAWrongKey",
                    [
                        "        $this->fake();",
                        send(endpoint, "['X-API-Key' => 'wrong-key']", body),
                        _assert_status(401),
                    ],
                )
            )
        if endpoint["access"] != "public" and auth == "jwt":
            tests.append(
                test(
                    f"{name}RejectsAnExpiredToken",
                    [
                        "        $this->fake();",
                        send(endpoint, "['Authorization' => 'Bearer ' . self::token(self::ROLES, -60)]", body),
                        _assert_status(401),
                    ],
                )
            )
            tests.append(
                test(
                    f"{name}RejectsATokenSignedWithAnotherSecret",
                    [
                        "        $this->fake();",
                        send(
                            endpoint,
                            "['Authorization' => 'Bearer ' . self::token(self::ROLES, 60, 'another-secret-with-at-least-32-bytes')]",
                            body,
                        ),
                        _assert_status(401),
                    ],
                )
            )
        if endpoint["access"] == "roles" and auth == "jwt":
            tests.append(
                test(
                    f"{name}NeedsItsRole",
                    [
                        never,
                        send(endpoint, "['Authorization' => 'Bearer ' . self::token(['someone-else'])]", body),
                        _assert_status(403),
                    ],
                )
            )
    if endpoints:
        first = endpoints[0]
        tests.append(
            test(
                "AnUnexpectedErrorHidesItsDetails",
                [
                    f"        $this->fake()->method({php(first['operation'])})->willThrowException(new \\RuntimeException('internal detail'));",
                    send(
                        first,
                        "[]" if first["access"] == "public" else "self::credentials()",
                        as_json(sample_body(first, plan)) if first["body"] else None,
                    ),
                    _assert_status(500),
                    "        $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));",
                    "        $this->assertStringNotContainsString('internal detail', (string) $response->getContent());",
                ],
            )
        )
    return tests


def php_test_file(resource: dict, plan: dict, ns: str, frame: dict) -> dict:
    """The test file of a resource in a framework's frame."""
    auth = plan["settings"]["auth"]
    tests = _test_methods(resource, plan)
    code = "\n".join(lines(*tests))
    roles = list(
        dict.fromkeys(role for endpoint in written_endpoints(resource["endpoints"]) for role in endpoint["roles"])
    )
    operations = operations_interface(resource)
    uses = lines(
        auth == "jwt" and "use Firebase\\JWT\\JWT;",
        "Body::" in code and f"use {ns}\\Body;",
        f"use {ns}\\{operations};",
        "use PHPUnit\\Framework\\MockObject\\MockObject;",
        "use PHPUnit\\Framework\\MockObject\\Stub;",
        frame["base"]["use"],
        frame["uses"],
        uses_for(
            plan, [error["name"] for error in plan["errors"] if f"{error['name']}::class" in code], frame["namespace"]
        ),
        uses_for(plan, [endpoint["returns"] for endpoint in operations_of(resource)], frame["namespace"]),
    )
    return {
        "path": frame["path"](resource),
        "content": file_text(
            [
                "<?php",
                "",
                "declare(strict_types=1);",
                "",
                f"namespace {frame['namespace']};",
                "",
                sorted(dict.fromkeys(uses)),
                "",
                php_doc(
                    f"Tests of the endpoints of {resource['resource']} over a fake {resource['controller']}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API."
                ),
                f"final class {endpoints_class(resource)}Test extends {frame['base']['name']}",
                "{",
                auth == "apiKey" and f"    private const API_KEY = {php(TEST_API_KEY)};",
                auth == "jwt"
                and [
                    f"    private const SECRET = {php(TEST_JWT_SECRET)};",
                    f"    private const ROLES = [{', '.join(php(role) for role in roles)}];",
                ],
                bool(frame["fields"]) and ["", *frame["fields"]],
                "",
                "    protected function setUp(): void",
                "    {",
                "        parent::setUp();",
                test_environment(plan, TEST_API_KEY, TEST_JWT_SECRET),
                frame["setUp"],
                "    }",
                "",
                f"    /** A fake {operations} whose calls the test checks, in place of the real one. */",
                f"    private function checkedFake(): {operations}&MockObject",
                "    {",
                f"        $fake = $this->createMock({operations}::class);",
                f"        {frame['register'](operations)}",
                "        return $fake;",
                "    }",
                "",
                f"    /** A fake {operations} that only answers, in place of the real one. */",
                f"    private function fake(): {operations}&Stub",
                "    {",
                f"        $fake = $this->createStub({operations}::class);",
                f"        {frame['register'](operations)}",
                "        return $fake;",
                "    }",
                auth == "apiKey"
                and [
                    "",
                    "    /** @return array<string, string> */",
                    "    private static function credentials(): array",
                    "    {",
                    "        return ['X-API-Key' => self::API_KEY];",
                    "    }",
                ],
                auth == "jwt"
                and [
                    "",
                    "    /** A token signed with the tests' secret, with these roles. @param list<string> $roles */",
                    "    private static function token(array $roles, int $expiresIn = 60, string $secret = self::SECRET): string",
                    "    {",
                    "        return JWT::encode(['sub' => 'test', 'exp' => time() + $expiresIn, 'roles' => $roles], $secret, 'HS256');",
                    "    }",
                    "",
                    "    /** @return array<string, string> */",
                    "    private static function credentials(): array",
                    "    {",
                    "        return ['Authorization' => 'Bearer ' . self::token(self::ROLES)];",
                    "    }",
                ],
                "",
                "    /** @param array<string, string> $headers */",
                f"    private function send(string $method, string $uri, ?string $body, array $headers): {frame['response']}",
                "    {",
                "        $server = ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];",
                "        foreach ($headers as $name => $value) {",
                "            $server['HTTP_' . strtoupper(str_replace('-', '_', $name))] = $value;",
                "        }",
                frame["send"],
                "    }",
                tests,
                "}",
            ]
        ),
    }
