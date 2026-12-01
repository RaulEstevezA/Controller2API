/**
 * The tests of a PHP layer, the same for Laravel and Symfony (decision 26): each endpoint over a fake of its
 * operations, with each status, each domain error, the body checks and who may call it. Each framework gives only
 * its frame: the base class, how the fake replaces the real operations, and how a request is sent.
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanResource } from './plan.ts'
import {
  endpointsClass,
  ERROR_ANSWERS,
  fakeAnswer,
  operationsInterface,
  operationsOf,
  php,
  phpDoc,
  testEnvironment,
  uninitialized,
  usesFor,
} from './phpCommon.ts'
import { brokenField, pageCheck, sampleBody, sampleUrl, TEST_API_KEY, TEST_JWT_SECRET, upperFirst, writtenEndpoints } from './samples.ts'
import { fileText, lines, type Line } from './text.ts'

/** What a framework gives the tests. */
export interface PhpTestFrame {
  /** The file of the tests, its namespace and the class they extend */
  path: (resource: PlanResource) => string
  namespace: string
  base: { use: string; name: string }
  /** More `use` lines the frame needs */
  uses: string[]
  /** Lines of setUp after the environment is set (`$this->client = static::createClient();`) */
  setUp: string[]
  /** Fields of the class the frame needs */
  fields: string[]
  /** The statement that puts `$fake` in place of the real operations */
  register: (operations: string) => string
  /** The body of `send(string $method, string $uri, ?string $body, array $headers): Response` */
  send: string[]
  /** The type `send` returns */
  response: string
}

const assertStatus = (code: number) => `        $this->assertSame(${code}, $response->getStatusCode());`

/** The test methods of a resource. */
function testMethods(resource: PlanResource, plan: HttpPlan): Line[] {
  const auth = plan.settings.auth
  const endpoints = writtenEndpoints(resource.endpoints)
  const tests: Line[] = []
  const send = (endpoint: PlanEndpoint, credentials: string, body: string | null) =>
    `        $response = $this->send(${php(endpoint.method)}, ${php(sampleUrl(endpoint))}, ${body ?? 'null'}, ${credentials});`
  const json = (value: unknown) => php(JSON.stringify(value))
  const test = (name: string, body: Line[]) => ['', `    public function test${name}(): void`, '    {', body, '    }']
  for (const endpoint of endpoints) {
    const body = endpoint.body ? json(sampleBody(endpoint, plan)) : null
    const credentials = endpoint.access === 'public' ? '[]' : 'self::credentials()'
    const name = upperFirst(endpoint.name)
    const answer = fakeAnswer(endpoint)
    const never = `        $this->checkedFake()->expects($this->never())->method(${php(endpoint.operation)});`
    tests.push(
      test(`${name}Answers${endpoint.status}`, [
        `        $this->checkedFake()->expects($this->once())->method(${php(endpoint.operation)})${answer ? `->willReturn(${answer})` : ''};`,
        send(endpoint, credentials, body),
        assertStatus(endpoint.status),
      ]),
    )
    const page = pageCheck(endpoint)
    if (page)
      tests.push(
        test(`${name}KeepsAPageWithinItsLimits`, [
          `        $this->checkedFake()->expects($this->once())->method(${php(endpoint.operation)})->with(${page.expected.join(', ')})${answer ? `->willReturn(${answer})` : ''};`,
          `        $response = $this->send(${php(endpoint.method)}, ${php(page.url)}, null, ${credentials});`,
          assertStatus(endpoint.status),
        ]),
      )
    for (const error of plan.errors.filter((item) => endpoint.errors.includes(item.kind)))
      tests.push(
        test(`${name}Answers${ERROR_ANSWERS[error.kind].code}On${error.name}`, [
          `        $this->fake()->method(${php(endpoint.operation)})->willThrowException(${uninitialized(error.name)});`,
          send(endpoint, credentials, body),
          assertStatus(ERROR_ANSWERS[error.kind].code),
          "        $this->assertSame('application/problem+json', $response->headers->get('Content-Type'));",
        ]),
      )
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        test(`${name}RejectsAnUnknownField`, [
          never,
          send(endpoint, credentials, json({ ...sampleBody(endpoint, plan), unknownField: true })),
          assertStatus(400),
        ]),
      )
    const broken = plan.settings.validation === 'rules' ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        test(`${name}RejectsAValueThatBreaksARule`, [
          never,
          send(endpoint, credentials, json({ ...sampleBody(endpoint, plan), [broken.name]: broken.value })),
          assertStatus(422),
        ]),
      )
    if (endpoint.body)
      tests.push(
        test(`${name}RejectsMalformedJson`, [
          '        $this->fake();',
          send(endpoint, credentials, php('{"unclosed": ')),
          assertStatus(400),
        ]),
        test(`${name}RejectsATooLargeBody`, [
          '        $this->fake();',
          send(endpoint, credentials, `'"' . str_repeat('a', Body::MAX_BYTES) . '"'`),
          assertStatus(413),
        ]),
      )
    if (endpoint.access !== 'public') tests.push(test(`${name}NeedsCredentials`, [never, send(endpoint, '[]', body), assertStatus(401)]))
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        test(`${name}RejectsAWrongKey`, [
          '        $this->fake();',
          send(endpoint, "['X-API-Key' => 'wrong-key']", body),
          assertStatus(401),
        ]),
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        test(`${name}RejectsAnExpiredToken`, [
          '        $this->fake();',
          send(endpoint, "['Authorization' => 'Bearer ' . self::token(self::ROLES, -60)]", body),
          assertStatus(401),
        ]),
        test(`${name}RejectsATokenSignedWithAnotherSecret`, [
          '        $this->fake();',
          send(endpoint, "['Authorization' => 'Bearer ' . self::token(self::ROLES, 60, 'another-secret-with-at-least-32-bytes')]", body),
          assertStatus(401),
        ]),
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        test(`${name}NeedsItsRole`, [
          never,
          send(endpoint, "['Authorization' => 'Bearer ' . self::token(['someone-else'])]", body),
          assertStatus(403),
        ]),
      )
  }
  const first = endpoints[0]
  if (first)
    tests.push(
      test('AnUnexpectedErrorHidesItsDetails', [
        `        $this->fake()->method(${php(first.operation)})->willThrowException(new \\RuntimeException('internal detail'));`,
        send(first, first.access === 'public' ? '[]' : 'self::credentials()', first.body ? json(sampleBody(first, plan)) : null),
        assertStatus(500),
        "        $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));",
        "        $this->assertStringNotContainsString('internal detail', (string) $response->getContent());",
      ]),
    )
  return tests
}

/** The test file of a resource in a framework's frame. */
export function phpTestFile(resource: PlanResource, plan: HttpPlan, ns: string, frame: PhpTestFrame): GeneratedFile {
  const auth = plan.settings.auth
  const tests = testMethods(resource, plan)
  const code = lines(...tests).join('\n')
  const roles = [...new Set(writtenEndpoints(resource.endpoints).flatMap((endpoint) => endpoint.roles))]
  const operations = operationsInterface(resource)
  return {
    path: frame.path(resource),
    content: fileText([
      '<?php',
      '',
      'declare(strict_types=1);',
      '',
      `namespace ${frame.namespace};`,
      '',
      [
        ...new Set(
          lines(
            auth === 'jwt' && 'use Firebase\\JWT\\JWT;',
            code.includes('Body::') && `use ${ns}\\Body;`,
            `use ${ns}\\${operations};`,
            'use PHPUnit\\Framework\\MockObject\\MockObject;',
            'use PHPUnit\\Framework\\MockObject\\Stub;',
            frame.base.use,
            frame.uses,
            usesFor(
              plan,
              plan.errors.filter((error) => code.includes(`${error.name}::class`)).map((error) => error.name),
              frame.namespace,
            ),
            usesFor(
              plan,
              operationsOf(resource).map((endpoint) => endpoint.returns),
              frame.namespace,
            ),
          ),
        ),
      ].sort(),
      '',
      phpDoc(
        `Tests of the endpoints of ${resource.resource} over a fake ${resource.controller}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API.`,
      ),
      `final class ${endpointsClass(resource)}Test extends ${frame.base.name}`,
      '{',
      auth === 'apiKey' && `    private const API_KEY = ${php(TEST_API_KEY)};`,
      auth === 'jwt' && [
        `    private const SECRET = ${php(TEST_JWT_SECRET)};`,
        `    private const ROLES = [${roles.map(php).join(', ')}];`,
      ],
      frame.fields.length > 0 && ['', ...frame.fields],
      '',
      '    protected function setUp(): void',
      '    {',
      '        parent::setUp();',
      testEnvironment(plan, TEST_API_KEY, TEST_JWT_SECRET),
      frame.setUp,
      '    }',
      '',
      `    /** A fake ${operations} whose calls the test checks, in place of the real one. */`,
      `    private function checkedFake(): ${operations}&MockObject`,
      '    {',
      `        $fake = $this->createMock(${operations}::class);`,
      `        ${frame.register(operations)}`,
      '        return $fake;',
      '    }',
      '',
      `    /** A fake ${operations} that only answers, in place of the real one. */`,
      `    private function fake(): ${operations}&Stub`,
      '    {',
      `        $fake = $this->createStub(${operations}::class);`,
      `        ${frame.register(operations)}`,
      '        return $fake;',
      '    }',
      auth === 'apiKey' && [
        '',
        '    /** @return array<string, string> */',
        '    private static function credentials(): array',
        '    {',
        "        return ['X-API-Key' => self::API_KEY];",
        '    }',
      ],
      auth === 'jwt' && [
        '',
        "    /** A token signed with the tests' secret, with these roles. @param list<string> $roles */",
        '    private static function token(array $roles, int $expiresIn = 60, string $secret = self::SECRET): string',
        '    {',
        "        return JWT::encode(['sub' => 'test', 'exp' => time() + $expiresIn, 'roles' => $roles], $secret, 'HS256');",
        '    }',
        '',
        '    /** @return array<string, string> */',
        '    private static function credentials(): array',
        '    {',
        "        return ['Authorization' => 'Bearer ' . self::token(self::ROLES)];",
        '    }',
      ],
      '',
      '    /** @param array<string, string> $headers */',
      `    private function send(string $method, string $uri, ?string $body, array $headers): ${frame.response}`,
      '    {',
      "        $server = ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];",
      '        foreach ($headers as $name => $value) {',
      "            $server['HTTP_' . strtoupper(str_replace('-', '_', $name))] = $value;",
      '        }',
      frame.send,
      '    }',
      tests,
      '}',
    ]),
  }
}
