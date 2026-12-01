/**
 * The HTTP layer in Spring Boot 4 (Java 21): one `<Resource>Endpoints` class per controller that calls it and
 * answers (decision 14), the domain errors turned into problem details, a filter that limits the body and sets
 * security headers, the authentication (an API key or a JWT, with Spring Security) and MockMvc tests that call
 * every endpoint over a fake controller (decision 26). Without an application of Spring Boot, the minimal one is
 * written too (decision 21).
 */
import type { DomainErrorKind } from '../analysis/operations.ts'
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanResource, PlanValue } from './plan.ts'
import {
  ANSWERS,
  brokenField,
  lowerFirst,
  MAX_BODY_BYTES,
  pageCheck,
  sampleBody as bodySample,
  sampleUrl,
  TEST_API_KEY,
  TEST_JWT_SECRET,
  upperFirst,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, quoted, type Line } from './text.ts'

export const SPRING_BOOT_VERSION = '4.1.2'

/** Where the names of the JDK and of Spring are imported from. */
const KNOWN_IMPORTS: Record<string, string> = {
  BigDecimal: 'java.math.BigDecimal',
  BigInteger: 'java.math.BigInteger',
  List: 'java.util.List',
  Set: 'java.util.Set',
  Map: 'java.util.Map',
  Optional: 'java.util.Optional',
  UUID: 'java.util.UUID',
  LocalDate: 'java.time.LocalDate',
  LocalDateTime: 'java.time.LocalDateTime',
  LocalTime: 'java.time.LocalTime',
  Instant: 'java.time.Instant',
  OffsetDateTime: 'java.time.OffsetDateTime',
  ZonedDateTime: 'java.time.ZonedDateTime',
  CompletableFuture: 'java.util.concurrent.CompletableFuture',
  Pageable: 'org.springframework.data.domain.Pageable',
  Page: 'org.springframework.data.domain.Page',
}

const STATUS_NAMES: Record<number, string> = { 200: 'OK', 201: 'CREATED', 202: 'ACCEPTED', 204: 'NO_CONTENT' }

const ERROR_STATUS: Record<DomainErrorKind, { status: string; code: number; title: string }> = {
  notFound: { status: 'NOT_FOUND', code: 404, title: 'Not found' },
  conflict: { status: 'CONFLICT', code: 409, title: 'It conflicts with the current state' },
  validation: { status: 'UNPROCESSABLE_CONTENT', code: 422, title: 'The values break a rule' },
}

/** The package the shared classes go in: the controllers' own, or the longest one they share. */
function basePackage(plan: HttpPlan): string {
  const modules = plan.resources.map((resource) => resource.module.split('.').filter((part) => part !== ''))
  if (modules.length === 0) return 'app'
  const common: string[] = []
  for (let index = 0; index < modules[0].length; index++) {
    const part = modules[0][index]
    if (modules.every((module) => module[index] === part)) common.push(part)
    else break
  }
  return common.length > 0 ? common.join('.') : 'app'
}

const sourcePath = (pkg: string, name: string, test = false) => `src/${test ? 'test' : 'main'}/java/${pkg.replace(/\./g, '/')}/${name}.java`

const javaDoc = (text: string, indent = '') => {
  const body = text.split('\n')
  return body.length === 1
    ? `${indent}/** ${body[0]} */`
    : [`${indent}/**`, ...body.map((line) => `${indent} * ${line}`), `${indent} */`].join('\n')
}

/** The type names a Java type text uses: `Map<String, List<ProductRead>>` gives Map, String, List, ProductRead. */
const typeNames = (text: string) => [...text.matchAll(/[A-Za-z_][\w]*/g)].map((match) => match[0])

/**
 * The imports a set of names need in a package: the input's own types first (its `Page` is not Spring Data's),
 * then what the input imports, then the JDK's and Spring's.
 */
function importsFor(names: Iterable<string>, pkg: string, plan: HttpPlan): string[] {
  const found = new Set<string>()
  for (const name of names) {
    const location = plan.locations[name]
    if (location) {
      if (location.module !== '' && location.module !== pkg) found.add(`${location.module}.${name}`)
      continue
    }
    const imported = plan.imports.find((line) => line.endsWith(`.${name}`))
    if (imported) {
      if (!imported.startsWith(`${pkg}.`)) found.add(imported)
      continue
    }
    const known = KNOWN_IMPORTS[name]
    if (known) found.add(known)
  }
  return [...found].sort().map((line) => `import ${line};`)
}

/** The name of the class that answers the requests of a controller (`ProductEndpoints`). */
export const endpointsClass = (resource: PlanResource) => `${upperFirst(resource.resource)}Endpoints`

/** The name of the record a body of several values is read into (`UpdateProductBody`). */
const bodyRecord = (endpoint: PlanEndpoint) => `${upperFirst(endpoint.name)}Body`

const javaType = (value: PlanValue) => value.type ?? 'String'

/** Who may call an endpoint, as Spring Security's method security says it. */
function preAuthorize(endpoint: PlanEndpoint): string {
  if (endpoint.access === 'public') return '@PreAuthorize("permitAll()")'
  if (endpoint.access === 'roles') return `@PreAuthorize("hasAnyRole(${endpoint.roles.map((role) => `'${role}'`).join(', ')})")`
  return '@PreAuthorize("isAuthenticated()")'
}

function handler(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const field = lowerFirst(resource.controller)
  const parameters: string[] = []
  const callArguments: string[] = []
  const valid = plan.settings.validation === 'rules' ? '@Valid ' : ''
  for (const value of endpoint.arguments) {
    if (value.in === 'path') {
      parameters.push(`@PathVariable(${quoted(value.name)}) ${javaType(value)} ${value.name}`)
      callArguments.push(value.name)
    } else if (value.in === 'query' && value.page) {
      // A paging value left out is the method's default or a usual one, and a page never goes past its limits
      const page = value.page
      parameters.push(`@RequestParam(name = ${quoted(value.name)}, defaultValue = "${page.fallback}") ${javaType(value)} ${value.name}`)
      const atLeast = `Math.max(${value.name}, ${page.minimum})`
      callArguments.push(page.maximum === null ? atLeast : `Math.min(${atLeast}, ${page.maximum})`)
    } else if (value.in === 'query') {
      if (value.type === 'Pageable') parameters.push(`Pageable ${value.name}`)
      else
        parameters.push(
          `@RequestParam(name = ${quoted(value.name)}, required = ${value.optional ? 'false' : 'true'}) ${javaType(value)} ${value.name}`,
        )
      callArguments.push(value.name)
    } else if (endpoint.body && 'type' in endpoint.body) {
      parameters.push(`@RequestBody ${valid}${javaType(value)} ${value.name}`)
      callArguments.push(value.name)
    } else callArguments.push(`body.${value.name}()`)
  }
  if (endpoint.body && 'fields' in endpoint.body)
    parameters.splice(parameters.length, 0, `@RequestBody ${valid}${bodyRecord(endpoint)} body`)
  const mapping = `@${upperFirst(endpoint.method.toLowerCase())}Mapping`
  const call = `${field}.${endpoint.operation}(${callArguments.join(', ')})`
  const returns = endpoint.returns === '' ? 'void' : endpoint.returns
  return [
    '',
    javaDoc(`${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}.`, '    '),
    `    ${mapping}(${quoted(endpoint.fullPath)})`,
    endpoint.status !== 200 && STATUS_NAMES[endpoint.status] && `    @ResponseStatus(HttpStatus.${STATUS_NAMES[endpoint.status]})`,
    plan.settings.auth !== 'none' && `    ${preAuthorize(endpoint)}`,
    `    public ${returns} ${endpoint.name}(${parameters.join(', ')}) {`,
    endpoint.ownership &&
      '        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    returns === 'void' ? `        ${call};` : `        return ${call};`,
    '    }',
    endpoint.body &&
      'fields' in endpoint.body && [
        '',
        javaDoc(`The body of ${endpoint.name}: the values it passes to ${resource.controller}.${endpoint.operation}.`, '    '),
        `    public record ${bodyRecord(endpoint)}(${endpoint.body.fields.map((value) => `${javaType(value)} ${value.name}`).join(', ')}) {`,
        '    }',
      ],
  ]
}

function endpointsFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const name = endpointsClass(resource)
  const field = lowerFirst(resource.controller)
  const body = writtenEndpoints(resource.endpoints).flatMap((endpoint) => handler(endpoint, resource, plan))
  const used = new Set<string>([resource.controller])
  for (const endpoint of writtenEndpoints(resource.endpoints)) {
    for (const value of endpoint.arguments) for (const type of typeNames(javaType(value))) used.add(type)
    for (const type of typeNames(endpoint.returns)) used.add(type)
  }
  const code = lines(...body).join('\n')
  const imports = lines(
    importsFor(used, pkg, plan),
    code.includes('@Valid ') && 'import jakarta.validation.Valid;',
    code.includes('HttpStatus.') && 'import org.springframework.http.HttpStatus;',
    plan.settings.auth !== 'none' && 'import org.springframework.security.access.prepost.PreAuthorize;',
    ['Delete', 'Get', 'Patch', 'Post', 'Put']
      .filter((verb) => code.includes(`@${verb}Mapping`))
      .map((verb) => `import org.springframework.web.bind.annotation.${verb}Mapping;`),
    code.includes('@PathVariable') && 'import org.springframework.web.bind.annotation.PathVariable;',
    code.includes('@RequestBody') && 'import org.springframework.web.bind.annotation.RequestBody;',
    code.includes('@RequestParam') && 'import org.springframework.web.bind.annotation.RequestParam;',
    code.includes('@ResponseStatus') && 'import org.springframework.web.bind.annotation.ResponseStatus;',
    'import org.springframework.web.bind.annotation.RestController;',
  ).sort()
  return {
    path: sourcePath(pkg, name),
    content: fileText([
      `package ${pkg};`,
      '',
      imports,
      '',
      javaDoc(
        `HTTP endpoints of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.\nWritten by Controller2API; ${resource.controller} itself knows nothing of HTTP.`,
      ),
      '@RestController',
      `public class ${name} {`,
      '',
      `    private final ${resource.controller} ${field};`,
      '',
      `    public ${name}(${resource.controller} ${field}) {`,
      `        this.${field} = ${field};`,
      '    }',
      body,
      '}',
    ]),
  }
}

/** A problem detail answer, written by hand where Spring's own objects are not at hand (filters, security). */
const problemJson = (status: number, title: string, detail: string) => quoted(JSON.stringify({ title, status, detail }))

function errorsFile(plan: HttpPlan, pkg: string): GeneratedFile {
  const security = plan.settings.auth !== 'none'
  const domain = plan.errors
  const lines_ = lines(
    `package ${pkg};`,
    '',
    lines(
      importsFor(
        domain.map((error) => error.name),
        pkg,
        plan,
      ),
      'import org.slf4j.Logger;',
      'import org.slf4j.LoggerFactory;',
      'import org.springframework.http.HttpStatus;',
      'import org.springframework.http.MediaType;',
      'import org.springframework.http.ProblemDetail;',
      'import org.springframework.http.ResponseEntity;',
      'import org.springframework.http.converter.HttpMessageNotReadableException;',
      security && 'import org.springframework.security.access.AccessDeniedException;',
      security && 'import org.springframework.security.core.AuthenticationException;',
      'import org.springframework.web.ErrorResponse;',
      'import org.springframework.web.bind.MethodArgumentNotValidException;',
      'import org.springframework.web.bind.MissingServletRequestParameterException;',
      'import org.springframework.web.bind.annotation.ExceptionHandler;',
      'import org.springframework.web.bind.annotation.RestControllerAdvice;',
      'import org.springframework.web.method.annotation.HandlerMethodValidationException;',
      'import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;',
    ).sort(),
    '',
    javaDoc(
      'Answers every error of the endpoints as a problem detail (RFC 9457), with the status openapi.json describes.\nThe domain errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered\nwithout internal details.',
    ),
    '@RestControllerAdvice',
    'public class ApiErrors {',
    '',
    '    private static final Logger LOG = LoggerFactory.getLogger(ApiErrors.class);',
    '',
    '    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String detail) {',
    '        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);',
    '        body.setTitle(title);',
    '        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);',
    '    }',
    domain.map((error) => [
      '',
      `    @ExceptionHandler(${error.name}.class)`,
      `    ResponseEntity<ProblemDetail> ${lowerFirst(error.name)}(${error.name} error) {`,
      `        return problem(HttpStatus.${ERROR_STATUS[error.kind].status}, ${quoted(ERROR_STATUS[error.kind].title)}, error.getMessage());`,
      '    }',
    ]),
    plan.unplacedErrors.map((error) => [
      '',
      `    // TODO: the controllers throw ${error.name}, but the input does not say its package. Import it and add:`,
      `    // @ExceptionHandler(${error.name}.class)`,
      `    // ResponseEntity<ProblemDetail> ${lowerFirst(error.name)}(${error.name} error) {`,
      `    //     return problem(HttpStatus.${ERROR_STATUS[error.kind].status}, ${quoted(ERROR_STATUS[error.kind].title)}, error.getMessage());`,
      '    // }',
    ]),
    '',
    '    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class,',
    '            MissingServletRequestParameterException.class, HandlerMethodValidationException.class})',
    '    ResponseEntity<ProblemDetail> badRequest(Exception error) {',
    '        return problem(HttpStatus.BAD_REQUEST, "The request is not valid",',
    '                "Malformed JSON, a value of the wrong type, an unknown field or a missing value");',
    '    }',
    '',
    '    @ExceptionHandler(MethodArgumentNotValidException.class)',
    '    ResponseEntity<ProblemDetail> invalid(MethodArgumentNotValidException error) {',
    '        return problem(HttpStatus.UNPROCESSABLE_CONTENT, "The values break a rule", "Some values of the body break a rule of its type");',
    '    }',
    '',
    '    @ExceptionHandler(Exception.class)',
    '    ResponseEntity<ProblemDetail> unexpected(Exception error) throws Exception {',
    '        // Spring answers its own errors (no route, wrong method) and those of Spring Security (401, 403)',
    security
      ? '        if (error instanceof ErrorResponse || error instanceof AccessDeniedException || error instanceof AuthenticationException) {'
      : '        if (error instanceof ErrorResponse) {',
    '            throw error;',
    '        }',
    '        LOG.error("Unexpected error", error);',
    '        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "Something went wrong on the server", "The error was logged");',
    '    }',
    '}',
  )
  return { path: sourcePath(pkg, 'ApiErrors'), content: fileText(lines_) }
}

/**
 * The answer to what fails before an endpoint is reached (an address the API does not have, a method it does not
 * take, a request the server refuses): a problem detail too, instead of Spring Boot's own error page.
 */
/**
 * Where DB2CRUD's `Patch` lives, when a body of the plan has a field of it (decision 33): `app.common.Patch`; `Patch`
 * alone when the input does not say; null when no body uses it.
 */
export function patchClass(plan: HttpPlan): string | null {
  if (!plan.types.some((type) => type.fields.some((field) => /^Patch\b/.test(field.type ?? '')))) return null
  const module = plan.locations.Patch?.module || plan.modules.Patch || ''
  if (module) return `${module}.Patch`
  return plan.imports.find((line) => line.endsWith('.Patch')) ?? 'Patch'
}

/** Reads a field of an update into a DB2CRUD `Patch`, so Jackson can build the bodies that use it. */
function patchFile(pkg: string, patch: string): GeneratedFile {
  const own = patch.includes('.') && patch.slice(0, patch.lastIndexOf('.')) !== pkg
  return {
    path: sourcePath(pkg, 'PatchJson'),
    content: fileText([
      `package ${pkg};`,
      '',
      lines(
        own && `import ${patch};`,
        'import org.springframework.context.annotation.Bean;',
        'import org.springframework.context.annotation.Configuration;',
        'import tools.jackson.core.JsonParser;',
        'import tools.jackson.databind.BeanProperty;',
        'import tools.jackson.databind.DeserializationContext;',
        'import tools.jackson.databind.JavaType;',
        'import tools.jackson.databind.ValueDeserializer;',
        'import tools.jackson.databind.module.SimpleModule;',
      ).sort(),
      patch === 'Patch' && '// TODO: the input does not say where Patch lives: import it here.',
      '',
      javaDoc(
        'Reads a field of an update into a Patch: a field that comes, even as null, is Patch.of(its value); one left out\nstays null, which the services take as absent.',
      ),
      '@Configuration',
      'public class PatchJson {',
      '',
      '    @Bean',
      '    @SuppressWarnings({"unchecked", "rawtypes"})',
      '    SimpleModule patchModule() {',
      '        SimpleModule module = new SimpleModule("Patch");',
      '        module.addDeserializer((Class) Patch.class, new PatchDeserializer(null));',
      '        return module;',
      '    }',
      '',
      '    /** The deserializer of one field, which knows the type its Patch holds. */',
      '    static final class PatchDeserializer extends ValueDeserializer<Patch<?>> {',
      '',
      '        private final JavaType held;',
      '',
      '        PatchDeserializer(JavaType held) {',
      '            this.held = held;',
      '        }',
      '',
      '        @Override',
      '        public ValueDeserializer<?> createContextual(DeserializationContext context, BeanProperty property) {',
      '            JavaType type = property != null ? property.getType() : context.getContextualType();',
      '            return new PatchDeserializer(type != null && type.containedTypeCount() > 0 ? type.containedType(0) : null);',
      '        }',
      '',
      '        @Override',
      '        public Patch<?> deserialize(JsonParser parser, DeserializationContext context) {',
      '            return Patch.of(held == null ? context.readValue(parser, Object.class) : context.readValue(parser, held));',
      '        }',
      '',
      '        @Override',
      '        public Patch<?> getNullValue(DeserializationContext context) {',
      '            return Patch.of(null);',
      '        }',
      '    }',
      '}',
    ]),
  }
}

function errorPageFile(pkg: string): GeneratedFile {
  const answer = (status: string, title: string, detail: string) =>
    `            case ${status} -> problem(status, ${quoted(title)}, ${quoted(detail)});`
  return {
    path: sourcePath(pkg, 'ApiErrorPage'),
    content: fileText([
      `package ${pkg};`,
      '',
      'import jakarta.servlet.RequestDispatcher;',
      'import jakarta.servlet.http.HttpServletRequest;',
      'import org.springframework.boot.webmvc.error.ErrorController;',
      'import org.springframework.http.HttpStatus;',
      'import org.springframework.http.MediaType;',
      'import org.springframework.http.ProblemDetail;',
      'import org.springframework.http.ResponseEntity;',
      'import org.springframework.web.bind.annotation.RequestMapping;',
      'import org.springframework.web.bind.annotation.RestController;',
      '',
      javaDoc(
        "What fails before an endpoint is reached (an address the API does not have, a method it does not take, a request\nthe server refuses) answered as a problem detail too, in place of Spring Boot's own error page.",
      ),
      '@RestController',
      'public class ApiErrorPage implements ErrorController {',
      '',
      '    @RequestMapping("/error")',
      '    ResponseEntity<ProblemDetail> error(HttpServletRequest request) {',
      '        Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);',
      '        HttpStatus found = HttpStatus.resolve(code instanceof Integer value ? value : 500);',
      '        HttpStatus status = found == null ? HttpStatus.INTERNAL_SERVER_ERROR : found;',
      '        return switch (status.value()) {',
      answer('404', ANSWERS.notFound.title, ANSWERS.notFound.detail),
      answer('405', ANSWERS.method.title, ANSWERS.method.detail),
      answer('413', ANSWERS.tooLarge.title, ANSWERS.tooLarge.detail),
      '            default -> status.is5xxServerError()',
      `                    ? problem(status, ${quoted(ANSWERS.unexpected.title)}, ${quoted(ANSWERS.unexpected.detail)})`,
      `                    : problem(status, ${quoted(ANSWERS.badRequest.title)}, ${quoted(ANSWERS.badRequest.detail)});`,
      '        };',
      '    }',
      '',
      '    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String detail) {',
      '        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);',
      '        body.setTitle(title);',
      '        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);',
      '    }',
      '}',
    ]),
  }
}

function guardFile(pkg: string): GeneratedFile {
  return {
    path: sourcePath(pkg, 'HttpGuardFilter'),
    content: fileText([
      `package ${pkg};`,
      '',
      'import jakarta.servlet.FilterChain;',
      'import jakarta.servlet.ServletException;',
      'import jakarta.servlet.http.HttpServletRequest;',
      'import jakarta.servlet.http.HttpServletResponse;',
      'import java.io.IOException;',
      'import org.springframework.stereotype.Component;',
      'import org.springframework.web.filter.OncePerRequestFilter;',
      '',
      javaDoc(
        'Guards every request: refuses a body larger than MAX_BODY_BYTES with 413, and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer). A body sent without its length (chunked) is limited by\nthe server: set server.tomcat.max-swallow-size to the same value.',
      ),
      '@Component',
      'public class HttpGuardFilter extends OncePerRequestFilter {',
      '',
      `    static final long MAX_BODY_BYTES = ${MAX_BODY_BYTES};`,
      '',
      '    @Override',
      '    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)',
      '            throws ServletException, IOException {',
      '        response.setHeader("X-Content-Type-Options", "nosniff");',
      '        response.setHeader("X-Frame-Options", "DENY");',
      '        response.setHeader("Cache-Control", "no-store");',
      '        response.setHeader("Referrer-Policy", "no-referrer");',
      '        if (request.getContentLengthLong() > MAX_BODY_BYTES) {',
      '            response.setStatus(413);',
      '            response.setContentType("application/problem+json");',
      `            response.getWriter().write(${problemJson(413, 'The body is too large', `The body may have ${MAX_BODY_BYTES} bytes at most`)});`,
      '            return;',
      '        }',
      '        chain.doFilter(request, response);',
      '    }',
      '}',
    ]),
  }
}

/** The routes anyone may call: the public endpoints, and the ones the controllers serve with their own HTTP. */
const openRoutes = (plan: HttpPlan) =>
  plan.resources.flatMap((resource) => resource.endpoints).filter((endpoint) => endpoint.declared || endpoint.access === 'public')

function securityFiles(plan: HttpPlan, pkg: string): GeneratedFile[] {
  if (plan.settings.auth === 'none') return []
  const jwt = plan.settings.auth === 'jwt'
  const files: GeneratedFile[] = []
  if (!jwt)
    files.push({
      path: sourcePath(pkg, 'ApiKeyFilter'),
      content: fileText([
        `package ${pkg};`,
        '',
        'import jakarta.servlet.FilterChain;',
        'import jakarta.servlet.ServletException;',
        'import jakarta.servlet.http.HttpServletRequest;',
        'import jakarta.servlet.http.HttpServletResponse;',
        'import java.io.IOException;',
        'import java.nio.charset.StandardCharsets;',
        'import java.security.MessageDigest;',
        'import java.util.Arrays;',
        'import java.util.List;',
        'import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;',
        'import org.springframework.security.core.context.SecurityContextHolder;',
        'import org.springframework.web.filter.OncePerRequestFilter;',
        '',
        javaDoc(
          'API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is.',
        ),
        'public class ApiKeyFilter extends OncePerRequestFilter {',
        '',
        '    private final List<String> keys;',
        '',
        '    public ApiKeyFilter(String keys) {',
        '        this.keys = Arrays.stream(keys.split(",")).map(String::trim).filter(key -> !key.isEmpty()).toList();',
        '    }',
        '',
        '    /** Compares in constant time, so the answer time says nothing about the key. */',
        '    private static boolean same(String a, String b) {',
        '        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));',
        '    }',
        '',
        '    @Override',
        '    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)',
        '            throws ServletException, IOException {',
        '        String key = request.getHeader("X-API-Key");',
        '        if (key != null && keys.stream().anyMatch(valid -> same(key, valid))) {',
        '            SecurityContextHolder.getContext().setAuthentication(',
        '                    UsernamePasswordAuthenticationToken.authenticated("api-key", null, List.of()));',
        '        }',
        '        chain.doFilter(request, response);',
        '    }',
        '}',
      ]),
    })
  files.push({
    path: sourcePath(pkg, 'SecurityConfig'),
    content: fileText([
      `package ${pkg};`,
      '',
      lines(
        jwt && 'import java.nio.charset.StandardCharsets;',
        jwt && 'import java.util.ArrayList;',
        jwt && 'import java.util.List;',
        jwt && 'import javax.crypto.spec.SecretKeySpec;',
        'import jakarta.servlet.http.HttpServletResponse;',
        'import java.io.IOException;',
        'import org.springframework.beans.factory.annotation.Value;',
        'import org.springframework.context.annotation.Bean;',
        'import org.springframework.context.annotation.Configuration;',
        'import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;',
        'import org.springframework.security.config.annotation.web.builders.HttpSecurity;',
        'import org.springframework.security.config.http.SessionCreationPolicy;',
        jwt && [
          'import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;',
          'import org.springframework.security.oauth2.core.OAuth2Error;',
          'import org.springframework.security.oauth2.core.OAuth2TokenValidator;',
          'import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;',
          'import org.springframework.security.oauth2.jose.jws.MacAlgorithm;',
          'import org.springframework.security.oauth2.jwt.BadJwtException;',
          'import org.springframework.security.oauth2.jwt.Jwt;',
          'import org.springframework.security.oauth2.jwt.JwtClaimValidator;',
          'import org.springframework.security.oauth2.jwt.JwtDecoder;',
          'import org.springframework.security.oauth2.jwt.JwtValidators;',
          'import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;',
          'import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;',
          'import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;',
        ],
        !jwt && 'import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;',
        'import org.springframework.http.HttpMethod;',
        'import org.springframework.security.web.SecurityFilterChain;',
      ).sort(),
      '',
      javaDoc(
        jwt
          ? 'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Each endpoint says who may call it with @PreAuthorize. CORS stays closed: no other origin may call it.'
          : 'API key authentication (see ApiKeyFilter). Each endpoint says who may call it with @PreAuthorize. CORS stays\nclosed: no other origin may call it.',
      ),
      '@Configuration',
      '@EnableMethodSecurity',
      'public class SecurityConfig {',
      '',
      '    @Bean',
      `    SecurityFilterChain apiSecurity(HttpSecurity http${jwt ? ', JwtDecoder decoder' : ', @Value("${app.api-keys:}") String keys'}) throws Exception {`,
      '        http.csrf(csrf -> csrf.disable())',
      '                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))',
      '                // Anything but the open routes needs credentials before its body is read; @PreAuthorize checks the roles',
      '                .authorizeHttpRequests(requests -> requests',
      openRoutes(plan).map(
        (endpoint) => `                        .requestMatchers(HttpMethod.${endpoint.method}, ${quoted(endpoint.fullPath)}).permitAll()`,
      ),
      '                        .requestMatchers("/error").permitAll()',
      '                        .anyRequest().authenticated())',
      '                .exceptionHandling(errors -> errors',
      `                        .authenticationEntryPoint((request, response, error) -> write(response, 401, ${problemJson(401, 'No valid credentials', 'Missing or invalid credentials')}))`,
      `                        .accessDeniedHandler((request, response, error) -> write(response, 403, ${problemJson(403, 'The credentials do not allow it', 'The credentials do not allow this operation')})))`,
      jwt
        ? [
            '                .oauth2ResourceServer(server -> server',
            `                        .authenticationEntryPoint((request, response, error) -> write(response, 401, ${problemJson(401, 'No valid credentials', 'Missing or invalid credentials')}))`,
            '                        .jwt(token -> token.decoder(decoder).jwtAuthenticationConverter(roles())));',
          ]
        : '                .addFilterBefore(new ApiKeyFilter(keys), AnonymousAuthenticationFilter.class);',
      '        return http.build();',
      '    }',
      jwt && [
        '',
        '    /** Roles from the "roles" claim, as ROLE_<name> authorities for hasAnyRole(...). */',
        '    private static JwtAuthenticationConverter roles() {',
        '        JwtGrantedAuthoritiesConverter authorities = new JwtGrantedAuthoritiesConverter();',
        '        authorities.setAuthoritiesClaimName("roles");',
        '        authorities.setAuthorityPrefix("ROLE_");',
        '        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();',
        '        converter.setJwtGrantedAuthoritiesConverter(authorities);',
        '        return converter;',
        '    }',
        '',
        '    /** Verifies the signature, the expiry (required), and the audience and issuer when they are configured.',
        '     * Without JWT_SECRET, every token is rejected. */',
        '    @Bean',
        '    JwtDecoder jwtDecoder(@Value("${app.jwt.secret:}") String secret, @Value("${app.jwt.audience:}") String audience,',
        '            @Value("${app.jwt.issuer:}") String issuer) {',
        '        if (secret.isEmpty()) {',
        '            return token -> {',
        '                throw new BadJwtException("JWT_SECRET is not configured");',
        '            };',
        '        }',
        '        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"))',
        '                .macAlgorithm(MacAlgorithm.HS256)',
        '                .build();',
        '        OAuth2TokenValidator<Jwt> expiry = token -> token.getExpiresAt() != null',
        '                ? OAuth2TokenValidatorResult.success()',
        '                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "The token has no expiry", null));',
        '        List<OAuth2TokenValidator<Jwt>> validators = new ArrayList<>(',
        '                List.of(issuer.isEmpty() ? JwtValidators.createDefault() : JwtValidators.createDefaultWithIssuer(issuer), expiry));',
        '        if (!audience.isEmpty()) {',
        '            validators.add(new JwtClaimValidator<List<String>>("aud", values -> values != null && values.contains(audience)));',
        '        }',
        '        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(validators));',
        '        return decoder;',
        '    }',
      ],
      '',
      '    private static void write(HttpServletResponse response, int status, String body) throws IOException {',
      '        response.setStatus(status);',
      '        response.setContentType("application/problem+json");',
      '        response.getWriter().write(body);',
      '    }',
      '}',
    ]),
  })
  return files
}

/** The controllers as beans, built with their dependencies, when CRUD2Controller did not register them (decision 5 of CRUD2Controller). */
function beansFile(plan: HttpPlan, pkg: string): GeneratedFile | null {
  if (plan.container === 'spring') return null
  const used = new Set<string>()
  for (const resource of plan.resources) {
    used.add(resource.controller)
    for (const dependency of resource.dependencies) for (const name of typeNames(dependency.type)) used.add(name)
  }
  return {
    path: sourcePath(pkg, 'ControllerBeans'),
    content: fileText([
      `package ${pkg};`,
      '',
      lines(
        importsFor(used, pkg, plan),
        'import org.springframework.context.annotation.Bean;',
        'import org.springframework.context.annotation.Configuration;',
      ).sort(),
      '',
      javaDoc(
        'The controllers as Spring beans, so the endpoints receive them. Each one is built with what its constructor\ntakes, which Spring finds among your beans: register them (@Service, @Repository) if they are not yet.',
      ),
      '@Configuration',
      'public class ControllerBeans {',
      plan.resources.map((resource) => [
        '',
        '    @Bean',
        `    ${resource.controller} ${lowerFirst(resource.controller)}(${resource.dependencies.map((dependency) => `${dependency.type} ${dependency.name}`).join(', ')}) {`,
        `        return new ${resource.controller}(${resource.dependencies.map((dependency) => dependency.name).join(', ')});`,
        '    }',
      ]),
      '}',
    ]),
  }
}

const sampleBody = (endpoint: PlanEndpoint, plan: HttpPlan) => JSON.stringify(bodySample(endpoint, plan))

/** Mockito's matcher for an argument of a type: primitives need their own. */
function matcher(type: string | null): string {
  switch (type) {
    case 'long':
      return 'anyLong()'
    case 'int':
      return 'anyInt()'
    case 'short':
      return 'anyShort()'
    case 'double':
      return 'anyDouble()'
    case 'float':
      return 'anyFloat()'
    case 'boolean':
      return 'anyBoolean()'
    default:
      return 'any()'
  }
}

function testFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const name = `${endpointsClass(resource)}Test`
  const field = lowerFirst(resource.controller)
  const auth = plan.settings.auth
  const credentials =
    auth === 'apiKey'
      ? `.header("X-API-Key", ${quoted(TEST_API_KEY)})`
      : auth === 'jwt'
        ? '.header("Authorization", "Bearer " + token())'
        : ''
  const tests: Line[] = []
  for (const endpoint of writtenEndpoints(resource.endpoints)) {
    const verb = endpoint.method.toLowerCase()
    const request = (extra: string, body?: string, withCredentials = true) =>
      `mvc.perform(${verb}(${quoted(sampleUrl(endpoint))})${body !== undefined ? `.contentType(MediaType.APPLICATION_JSON).content(${body})` : ''}${withCredentials && endpoint.access !== 'public' ? credentials : ''}${extra})`
    const body = endpoint.body ? quoted(sampleBody(endpoint, plan)) : undefined
    tests.push(
      '',
      '    @Test',
      `    void ${endpoint.name}Answers${endpoint.status}() throws Exception {`,
      `        ${request('', body)}`,
      `                .andExpect(status().is(${endpoint.status}));`,
      '    }',
    )
    const page = pageCheck(endpoint)
    if (page) {
      // A long parameter takes a long literal, so Mockito matches the boxed value
      const expected = endpoint.arguments.map(
        (value, index) => `${page.expected[index]}${/^(long|Long)$/.test(value.type ?? '') ? 'L' : ''}`,
      )
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}KeepsAPageWithinItsLimits() throws Exception {`,
        `        mvc.perform(${verb}(${quoted(page.url)})${endpoint.access !== 'public' ? credentials : ''})`,
        `                .andExpect(status().is(${endpoint.status}));`,
        `        verify(${field}).${endpoint.operation}(${expected.join(', ')});`,
        '    }',
      )
    }
    const errors = plan.errors.filter((error) => endpoint.errors.includes(error.kind))
    for (const error of errors) {
      const args = endpoint.arguments.map((value) => matcher(value.type)).join(', ')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}Answers${ERROR_STATUS[error.kind].code}On${error.name}() throws Exception {`,
        `        doThrow(${error.name}.class).when(${field}).${endpoint.operation}(${args});`,
        `        ${request('', body)}`,
        `                .andExpect(status().is(${ERROR_STATUS[error.kind].code}));`,
        '    }',
      )
    }
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsAnUnknownField() throws Exception {`,
        `        ${request('', quoted(JSON.stringify({ ...JSON.parse(sampleBody(endpoint, plan)), unknownField: true })))}`,
        '                .andExpect(status().isBadRequest());',
        '    }',
      )
    // @Valid checks the rules the DTO declares: only a body of a type of the input carries them
    const broken = plan.settings.validation === 'rules' && endpoint.body && 'type' in endpoint.body ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsAValueThatBreaksARule() throws Exception {`,
        `        ${request('', quoted(JSON.stringify({ ...JSON.parse(sampleBody(endpoint, plan)), [broken.name]: broken.value })))}`,
        '                .andExpect(status().is(422));',
        '    }',
      )
    if (endpoint.body)
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsMalformedJson() throws Exception {`,
        `        ${request('', quoted('{"unclosed": '))}`,
        '                .andExpect(status().isBadRequest());',
        '    }',
      )
    if (endpoint.access !== 'public')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}NeedsCredentials() throws Exception {`,
        `        ${request('', body, false)}`,
        '                .andExpect(status().isUnauthorized());',
        '    }',
      )
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsAWrongKey() throws Exception {`,
        `        mvc.perform(${verb}(${quoted(sampleUrl(endpoint))})${body !== undefined ? `.contentType(MediaType.APPLICATION_JSON).content(${body})` : ''}.header("X-API-Key", "wrong-key"))`,
        '                .andExpect(status().isUnauthorized());',
        '    }',
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}NeedsItsRole() throws Exception {`,
        `        mvc.perform(${verb}(${quoted(sampleUrl(endpoint))})${body !== undefined ? `.contentType(MediaType.APPLICATION_JSON).content(${body})` : ''}.header("Authorization", "Bearer " + token("someone-else")))`,
        '                .andExpect(status().isForbidden());',
        '    }',
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsAnExpiredToken() throws Exception {`,
        `        mvc.perform(${verb}(${quoted(sampleUrl(endpoint))})${body !== undefined ? `.contentType(MediaType.APPLICATION_JSON).content(${body})` : ''}.header("Authorization", "Bearer " + expiredToken()))`,
        '                .andExpect(status().isUnauthorized());',
        '    }',
      )
    if (endpoint.body)
      tests.push(
        '',
        '    @Test',
        `    void ${endpoint.name}RejectsATooLargeBody() throws Exception {`,
        `        ${request('', `"\\"" + "a".repeat((int) HttpGuardFilter.MAX_BODY_BYTES) + "\\""`)}`,
        '                .andExpect(status().isPayloadTooLarge());',
        '    }',
      )
  }
  const code = lines(...tests).join('\n')
  const roles = [...new Set(resource.endpoints.flatMap((endpoint) => endpoint.roles))]
  const properties = auth === 'apiKey' ? `"app.api-keys=${TEST_API_KEY}"` : auth === 'jwt' ? `"app.jwt.secret=${TEST_JWT_SECRET}"` : null
  return {
    path: sourcePath(pkg, name, true),
    content: fileText([
      `package ${pkg};`,
      '',
      lines(
        code.includes('anyLong()') && 'import static org.mockito.ArgumentMatchers.anyLong;',
        code.includes('anyInt()') && 'import static org.mockito.ArgumentMatchers.anyInt;',
        code.includes('anyShort()') && 'import static org.mockito.ArgumentMatchers.anyShort;',
        code.includes('anyDouble()') && 'import static org.mockito.ArgumentMatchers.anyDouble;',
        code.includes('anyFloat()') && 'import static org.mockito.ArgumentMatchers.anyFloat;',
        code.includes('anyBoolean()') && 'import static org.mockito.ArgumentMatchers.anyBoolean;',
        code.includes('any()') && 'import static org.mockito.ArgumentMatchers.any;',
        code.includes('doThrow(') && 'import static org.mockito.Mockito.doThrow;',
        code.includes('verify(') && 'import static org.mockito.Mockito.verify;',
        ['delete', 'get', 'patch', 'post', 'put']
          .filter((verb) => code.includes(`perform(${verb}(`))
          .map((verb) => `import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.${verb};`),
        'import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;',
        auth !== 'none' && 'import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;',
      ).sort(),
      '',
      lines(
        importsFor(
          [
            ...plan.resources.map((item) => item.controller),
            ...plan.errors.filter((error) => code.includes(`${error.name}.class`)).map((error) => error.name),
          ],
          pkg,
          plan,
        ),
        auth === 'jwt' && [
          'import com.nimbusds.jose.JWSAlgorithm;',
          'import com.nimbusds.jose.JWSHeader;',
          'import com.nimbusds.jose.crypto.MACSigner;',
          'import com.nimbusds.jwt.JWTClaimsSet;',
          'import com.nimbusds.jwt.SignedJWT;',
          'import java.nio.charset.StandardCharsets;',
          'import java.util.Date;',
          'import java.util.List;',
        ],
        'import org.junit.jupiter.api.BeforeEach;',
        'import org.junit.jupiter.api.Test;',
        'import org.springframework.beans.factory.annotation.Autowired;',
        'import org.springframework.boot.test.context.SpringBootTest;',
        code.includes('MediaType.') && 'import org.springframework.http.MediaType;',
        'import org.springframework.test.context.bean.override.mockito.MockitoBean;',
        'import org.springframework.test.web.servlet.MockMvc;',
        'import org.springframework.test.web.servlet.setup.MockMvcBuilders;',
        'import org.springframework.web.context.WebApplicationContext;',
      ).sort(),
      '',
      javaDoc(
        `Tests of the endpoints of ${resource.resource} over a fake ${resource.controller}: each status, each domain error,\nthe body checks and who may call them. Written by Controller2API.`,
      ),
      properties ? `@SpringBootTest(properties = ${properties})` : '@SpringBootTest',
      `class ${name} {`,
      '',
      '    @Autowired',
      '    private WebApplicationContext context;',
      '',
      '    @MockitoBean',
      `    private ${resource.controller} ${field};`,
      plan.resources
        .filter((item) => item.controller !== resource.controller)
        .map((item) => [
          '',
          `    /** Faked too, so the application starts without what ${item.controller} needs. */`,
          '    @MockitoBean',
          `    private ${item.controller} ${lowerFirst(item.controller)};`,
        ]),
      '',
      '    private MockMvc mvc;',
      '',
      '    @BeforeEach',
      '    void setUp() {',
      auth === 'none'
        ? '        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(new HttpGuardFilter()).build();'
        : '        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(new HttpGuardFilter()).apply(springSecurity()).build();',
      '    }',
      auth === 'jwt' && [
        '',
        `    /** A token signed with the tests' secret, valid for a minute, with ${roles.length > 0 ? 'the roles of these endpoints' : 'no roles'}. */`,
        '    private static String token(String... roles) throws Exception {',
        '        return sign(new Date(System.currentTimeMillis() + 60_000), roles);',
        '    }',
        '',
        roles.length > 0 && [
          '    private static String token() throws Exception {',
          `        return token(${roles.map(quoted).join(', ')});`,
          '    }',
          '',
        ],
        '    private static String expiredToken() throws Exception {',
        '        return sign(new Date(System.currentTimeMillis() - 60_000));',
        '    }',
        '',
        '    private static String sign(Date expiry, String... roles) throws Exception {',
        '        JWTClaimsSet claims = new JWTClaimsSet.Builder().subject("test").expirationTime(expiry).claim("roles", List.of(roles)).build();',
        '        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), claims);',
        `        jwt.sign(new MACSigner(${quoted(TEST_JWT_SECRET)}.getBytes(StandardCharsets.UTF_8)));`,
        '        return jwt.serialize();',
        '    }',
      ],
      tests,
      '}',
    ]),
  }
}

// The minimal application, when the user has none (decision 21)

function pomFile(plan: HttpPlan, pkg: string): GeneratedFile {
  const dependency = (group: string, artifact: string, scope?: string) => [
    '        <dependency>',
    `            <groupId>${group}</groupId>`,
    `            <artifactId>${artifact}</artifactId>`,
    scope && `            <scope>${scope}</scope>`,
    '        </dependency>',
  ]
  const auth = plan.settings.auth
  return {
    path: 'pom.xml',
    content: fileText([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- Maven build of the HTTP layer written by Controller2API, with the minimal Spring Boot application. -->',
      '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
      '    <modelVersion>4.0.0</modelVersion>',
      '',
      '    <parent>',
      '        <groupId>org.springframework.boot</groupId>',
      '        <artifactId>spring-boot-starter-parent</artifactId>',
      `        <version>${SPRING_BOOT_VERSION}</version>`,
      '        <relativePath/>',
      '    </parent>',
      '',
      `    <groupId>${pkg}</groupId>`,
      '    <artifactId>api</artifactId>',
      '    <version>0.1.0</version>',
      '    <description>REST API of the controllers, written by Controller2API</description>',
      '',
      '    <properties>',
      '        <java.version>21</java.version>',
      '    </properties>',
      '',
      '    <dependencies>',
      dependency('org.springframework.boot', 'spring-boot-starter-webmvc'),
      dependency('org.springframework.boot', 'spring-boot-starter-validation'),
      auth !== 'none' && dependency('org.springframework.boot', 'spring-boot-starter-security'),
      auth === 'jwt' && dependency('org.springframework.boot', 'spring-boot-starter-oauth2-resource-server'),
      dependency('org.springframework.boot', 'spring-boot-starter-webmvc-test', 'test'),
      auth !== 'none' && dependency('org.springframework.security', 'spring-security-test', 'test'),
      '    </dependencies>',
      '',
      '    <build>',
      '        <plugins>',
      '            <plugin>',
      '                <groupId>org.springframework.boot</groupId>',
      '                <artifactId>spring-boot-maven-plugin</artifactId>',
      '            </plugin>',
      '        </plugins>',
      '    </build>',
      '</project>',
    ]),
  }
}

function propertiesLines(plan: HttpPlan): Line[] {
  return [
    plan.settings.validation !== 'none' && [
      '# Unknown fields in a request body are an error, as openapi.json describes',
      'spring.jackson.deserialization.fail-on-unknown-properties=true',
    ],
    '# A body sent without its length is cut at the same size HttpGuardFilter allows',
    `server.tomcat.max-swallow-size=${MAX_BODY_BYTES}`,
    '# Errors never show internal details',
    'server.error.include-stacktrace=never',
    'server.error.include-message=never',
  ]
}

function applicationFiles(plan: HttpPlan, pkg: string): GeneratedFile[] {
  const auth = plan.settings.auth
  return [
    pomFile(plan, pkg),
    {
      path: sourcePath(pkg, 'Application'),
      content: fileText([
        `package ${pkg};`,
        '',
        'import org.springframework.boot.SpringApplication;',
        'import org.springframework.boot.autoconfigure.SpringBootApplication;',
        '',
        javaDoc('Starts the API. Written by Controller2API: the minimal Spring Boot application around the HTTP layer.'),
        '@SpringBootApplication',
        'public class Application {',
        '',
        '    public static void main(String[] args) {',
        '        SpringApplication.run(Application.class, args);',
        '    }',
        '}',
      ]),
    },
    {
      path: 'src/main/resources/application.properties',
      content: fileText([
        'server.port=${PORT:8080}',
        '',
        propertiesLines(plan),
        auth === 'apiKey' && ['', '# Accepted API keys, separated by commas (environment variable API_KEYS)', 'app.api-keys=${API_KEYS:}'],
        auth === 'jwt' && [
          '',
          '# Secret, audience and issuer of the tokens (environment variables JWT_SECRET, JWT_AUDIENCE, JWT_ISSUER)',
          'app.jwt.secret=${JWT_SECRET:}',
          'app.jwt.audience=${JWT_AUDIENCE:}',
          'app.jwt.issuer=${JWT_ISSUER:}',
        ],
      ]),
    },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
        '',
        '# Port the API listens on',
        'PORT=8080',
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
    { path: '.gitignore', content: fileText(['target/', '.env', '*.log', '.idea/', '.vscode/']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function springNeeds(plan: HttpPlan): string[] {
  const auth = plan.settings.auth
  return lines(
    'Dependencies: `spring-boot-starter-webmvc` and `spring-boot-starter-validation`' +
      (auth !== 'none' ? ', `spring-boot-starter-security`' : '') +
      (auth === 'jwt' ? ', `spring-boot-starter-oauth2-resource-server`' : '') +
      '; for the tests, `spring-boot-starter-webmvc-test`' +
      (auth !== 'none' ? ' and `spring-security-test`' : '') +
      '.',
    plan.settings.validation !== 'none' &&
      'In `application.properties`: `spring.jackson.deserialization.fail-on-unknown-properties=true`, so an unknown field is an error.',
    '`ApiErrorPage` answers `/error`: if your application has an `ErrorController` of its own, keep only one of them.',
    `In \`application.properties\`: \`server.tomcat.max-swallow-size=${MAX_BODY_BYTES}\`, \`server.error.include-stacktrace=never\` and \`server.error.include-message=never\`.`,
    auth === 'apiKey' && 'In `application.properties`: `app.api-keys=${API_KEYS:}`, and the keys in the environment variable `API_KEYS`.',
    auth === 'jwt' &&
      'In `application.properties`: `app.jwt.secret=${JWT_SECRET:}`, `app.jwt.audience=${JWT_AUDIENCE:}` and `app.jwt.issuer=${JWT_ISSUER:}`.',
  )
}

/** Writes the Spring Boot HTTP layer of a plan. */
export function writeSpringBoot(plan: HttpPlan): GeneratedFile[] {
  const pkg = basePackage(plan)
  // A controller that serves all its routes itself needs no endpoints class
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const files: GeneratedFile[] = [
    ...written.map((resource) => endpointsFile(resource, plan, pkg)),
    errorsFile(plan, pkg),
    errorPageFile(pkg),
    guardFile(pkg),
    ...(patchClass(plan) ? [patchFile(pkg, patchClass(plan)!)] : []),
    ...securityFiles(plan, pkg),
  ]
  const beans = beansFile(plan, pkg)
  if (beans) files.push(beans)
  files.push(...written.map((resource) => testFile(resource, plan, pkg)))
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, pkg))
  return files
}
