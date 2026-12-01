"""The HTTP layer in Spring Boot 4 (Java 21): one `<Resource>Endpoints` class per controller that calls it and answers
(decision 14), the domain errors turned into problem details, a filter that limits the body and sets security
headers, the authentication (an API key or a JWT, with Spring Security) and MockMvc tests that call every endpoint
over a fake controller (decision 26). Without an application of Spring Boot, the minimal one is written too
(decision 21) (web: core/generate/springBoot.ts)."""

from __future__ import annotations

import re

from .samples import (
    ANSWERS,
    MAX_BODY_BYTES,
    TEST_API_KEY,
    TEST_JWT_SECRET,
    broken_field,
    lower_first,
    page_check,
    sample_url,
    upper_first,
    written_endpoints,
)
from .samples import (
    sample_body as body_sample,
)
from .text import file_text, lines, quoted, to_json

SPRING_BOOT_VERSION = "4.1.2"

# Where the names of the JDK and of Spring are imported from
_KNOWN_IMPORTS = {
    "BigDecimal": "java.math.BigDecimal",
    "BigInteger": "java.math.BigInteger",
    "List": "java.util.List",
    "Set": "java.util.Set",
    "Map": "java.util.Map",
    "Optional": "java.util.Optional",
    "UUID": "java.util.UUID",
    "LocalDate": "java.time.LocalDate",
    "LocalDateTime": "java.time.LocalDateTime",
    "LocalTime": "java.time.LocalTime",
    "Instant": "java.time.Instant",
    "OffsetDateTime": "java.time.OffsetDateTime",
    "ZonedDateTime": "java.time.ZonedDateTime",
    "CompletableFuture": "java.util.concurrent.CompletableFuture",
    "Pageable": "org.springframework.data.domain.Pageable",
    "Page": "org.springframework.data.domain.Page",
}

_STATUS_NAMES = {200: "OK", 201: "CREATED", 202: "ACCEPTED", 204: "NO_CONTENT"}

_ERROR_STATUS = {
    "notFound": {"status": "NOT_FOUND", "code": 404, "title": "Not found"},
    "conflict": {"status": "CONFLICT", "code": 409, "title": "It conflicts with the current state"},
    "validation": {"status": "UNPROCESSABLE_CONTENT", "code": 422, "title": "The values break a rule"},
}


def _base_package(plan: dict) -> str:
    """The package the shared classes go in: the controllers' own, or the longest one they share."""
    modules = [[part for part in resource["module"].split(".") if part != ""] for resource in plan["resources"]]
    if not modules:
        return "app"
    common: list[str] = []
    for index, part in enumerate(modules[0]):
        if all(len(module) > index and module[index] == part for module in modules):
            common.append(part)
        else:
            break
    return ".".join(common) if common else "app"


def _source_path(pkg: str, name: str, test: bool = False) -> str:
    return f"src/{'test' if test else 'main'}/java/{pkg.replace('.', '/')}/{name}.java"


def _java_doc(text: str, indent: str = "") -> str:
    body = text.split("\n")
    if len(body) == 1:
        return f"{indent}/** {body[0]} */"
    return "\n".join([f"{indent}/**", *(f"{indent} * {line}" for line in body), f"{indent} */"])


def _type_names(text: str) -> list[str]:
    """The type names a Java type text uses: `Map<String, List<ProductRead>>` gives Map, String, List, ProductRead."""
    return re.findall(r"[A-Za-z_]\w*", text, re.ASCII)


def _imports_for(names, pkg: str, plan: dict) -> list[str]:
    """The imports a set of names need in a package: the input's own types first (its `Page` is not Spring Data's),
    then what the input imports, then the JDK's and Spring's."""
    found: list[str] = []

    def add(line: str) -> None:
        if line not in found:
            found.append(line)

    for name in names:
        location = plan["locations"].get(name)
        if location:
            if location["module"] != "" and location["module"] != pkg:
                add(f"{location['module']}.{name}")
            continue
        imported = next((line for line in plan["imports"] if line.endswith(f".{name}")), None)
        if imported:
            if not imported.startswith(f"{pkg}."):
                add(imported)
            continue
        known = _KNOWN_IMPORTS.get(name)
        if known:
            add(known)
    return [f"import {line};" for line in sorted(found)]


def endpoints_class(resource: dict) -> str:
    """The name of the class that answers the requests of a controller (`ProductEndpoints`)."""
    return f"{upper_first(resource['resource'])}Endpoints"


def _body_record(endpoint: dict) -> str:
    return f"{upper_first(endpoint['name'])}Body"


def _java_type(value: dict) -> str:
    return value["type"] if value["type"] is not None else "String"


def _pre_authorize(endpoint: dict) -> str:
    """Who may call an endpoint, as Spring Security's method security says it."""
    if endpoint["access"] == "public":
        return '@PreAuthorize("permitAll()")'
    if endpoint["access"] == "roles":
        return '@PreAuthorize("hasAnyRole(' + ", ".join(f"'{role}'" for role in endpoint["roles"]) + ')")'
    return '@PreAuthorize("isAuthenticated()")'


def _handler(endpoint: dict, resource: dict, plan: dict) -> list:
    field = lower_first(resource["controller"])
    parameters: list[str] = []
    call_arguments: list[str] = []
    valid = "@Valid " if plan["settings"]["validation"] == "rules" else ""
    body = endpoint["body"]
    for value in endpoint["arguments"]:
        if value["in"] == "path":
            parameters.append(f"@PathVariable({quoted(value['name'])}) {_java_type(value)} {value['name']}")
            call_arguments.append(value["name"])
        elif value["in"] == "query" and value.get("page"):
            # A paging value left out is the method's default or a usual one, and a page never goes past its limits
            page = value["page"]
            parameters.append(
                f'@RequestParam(name = {quoted(value["name"])}, defaultValue = "{page["fallback"]}") {_java_type(value)} {value["name"]}'
            )
            at_least = f"Math.max({value['name']}, {page['minimum']})"
            call_arguments.append(at_least if page["maximum"] is None else f"Math.min({at_least}, {page['maximum']})")
        elif value["in"] == "query":
            if value["type"] == "Pageable":
                parameters.append(f"Pageable {value['name']}")
            else:
                required = "false" if value["optional"] else "true"
                parameters.append(
                    f"@RequestParam(name = {quoted(value['name'])}, required = {required}) {_java_type(value)} {value['name']}"
                )
            call_arguments.append(value["name"])
        elif body and "type" in body:
            parameters.append(f"@RequestBody {valid}{_java_type(value)} {value['name']}")
            call_arguments.append(value["name"])
        else:
            call_arguments.append(f"body.{value['name']}()")
    if body and "fields" in body:
        parameters.append(f"@RequestBody {valid}{_body_record(endpoint)} body")
    mapping = f"@{upper_first(endpoint['method'].lower())}Mapping"
    call = f"{field}.{endpoint['operation']}({', '.join(call_arguments)})"
    returns = "void" if endpoint["returns"] == "" else endpoint["returns"]
    status_name = _STATUS_NAMES.get(endpoint["status"])
    return [
        "",
        _java_doc(f"{endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}.", "    "),
        f"    {mapping}({quoted(endpoint['fullPath'])})",
        endpoint["status"] != 200 and status_name and f"    @ResponseStatus(HttpStatus.{status_name})",
        plan["settings"]["auth"] != "none" and f"    {_pre_authorize(endpoint)}",
        f"    public {returns} {endpoint['name']}({', '.join(parameters)}) {{",
        endpoint["ownership"]
        and "        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        f"        {call};" if returns == "void" else f"        return {call};",
        "    }",
        bool(body)
        and "fields" in body
        and [
            "",
            _java_doc(
                f"The body of {endpoint['name']}: the values it passes to {resource['controller']}.{endpoint['operation']}.",
                "    ",
            ),
            f"    public record {_body_record(endpoint)}({', '.join(f'{_java_type(value)} {value["name"]}' for value in body['fields'])}) {{",
            "    }",
        ],
    ]


def _endpoints_file(resource: dict, plan: dict, pkg: str) -> dict:
    name = endpoints_class(resource)
    field = lower_first(resource["controller"])
    written = written_endpoints(resource["endpoints"])
    body = [line for endpoint in written for line in _handler(endpoint, resource, plan)]
    used = [resource["controller"]]
    for endpoint in written:
        for value in endpoint["arguments"]:
            used.extend(_type_names(_java_type(value)))
        used.extend(_type_names(endpoint["returns"]))
    code = "\n".join(lines(*body))
    imports = sorted(
        lines(
            _imports_for(dict.fromkeys(used), pkg, plan),
            "@Valid " in code and "import jakarta.validation.Valid;",
            "HttpStatus." in code and "import org.springframework.http.HttpStatus;",
            plan["settings"]["auth"] != "none" and "import org.springframework.security.access.prepost.PreAuthorize;",
            [
                f"import org.springframework.web.bind.annotation.{verb}Mapping;"
                for verb in ("Delete", "Get", "Patch", "Post", "Put")
                if f"@{verb}Mapping" in code
            ],
            "@PathVariable" in code and "import org.springframework.web.bind.annotation.PathVariable;",
            "@RequestBody" in code and "import org.springframework.web.bind.annotation.RequestBody;",
            "@RequestParam" in code and "import org.springframework.web.bind.annotation.RequestParam;",
            "@ResponseStatus" in code and "import org.springframework.web.bind.annotation.ResponseStatus;",
            "import org.springframework.web.bind.annotation.RestController;",
        )
    )
    return {
        "path": _source_path(pkg, name),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                imports,
                "",
                _java_doc(
                    f"HTTP endpoints of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.\nWritten by Controller2API; {resource['controller']} itself knows nothing of HTTP."
                ),
                "@RestController",
                f"public class {name} {{",
                "",
                f"    private final {resource['controller']} {field};",
                "",
                f"    public {name}({resource['controller']} {field}) {{",
                f"        this.{field} = {field};",
                "    }",
                body,
                "}",
            ]
        ),
    }


def _problem_json(status: int, title: str, detail: str) -> str:
    """A problem detail answer, written by hand where Spring's own objects are not at hand (filters, security)."""
    return quoted(to_json({"title": title, "status": status, "detail": detail}))


def _errors_file(plan: dict, pkg: str) -> dict:
    security = plan["settings"]["auth"] != "none"
    domain = plan["errors"]
    imports = sorted(
        lines(
            _imports_for([error["name"] for error in domain], pkg, plan),
            "import org.slf4j.Logger;",
            "import org.slf4j.LoggerFactory;",
            "import org.springframework.http.HttpStatus;",
            "import org.springframework.http.MediaType;",
            "import org.springframework.http.ProblemDetail;",
            "import org.springframework.http.ResponseEntity;",
            "import org.springframework.http.converter.HttpMessageNotReadableException;",
            security and "import org.springframework.security.access.AccessDeniedException;",
            security and "import org.springframework.security.core.AuthenticationException;",
            "import org.springframework.web.ErrorResponse;",
            "import org.springframework.web.bind.MethodArgumentNotValidException;",
            "import org.springframework.web.bind.MissingServletRequestParameterException;",
            "import org.springframework.web.bind.annotation.ExceptionHandler;",
            "import org.springframework.web.bind.annotation.RestControllerAdvice;",
            "import org.springframework.web.method.annotation.HandlerMethodValidationException;",
            "import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;",
        )
    )
    content = lines(
        f"package {pkg};",
        "",
        imports,
        "",
        _java_doc(
            "Answers every error of the endpoints as a problem detail (RFC 9457), with the status openapi.json describes.\nThe domain errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered\nwithout internal details."
        ),
        "@RestControllerAdvice",
        "public class ApiErrors {",
        "",
        "    private static final Logger LOG = LoggerFactory.getLogger(ApiErrors.class);",
        "",
        "    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String detail) {",
        "        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);",
        "        body.setTitle(title);",
        "        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);",
        "    }",
        [
            [
                "",
                f"    @ExceptionHandler({error['name']}.class)",
                f"    ResponseEntity<ProblemDetail> {lower_first(error['name'])}({error['name']} error) {{",
                f"        return problem(HttpStatus.{_ERROR_STATUS[error['kind']]['status']}, {quoted(_ERROR_STATUS[error['kind']]['title'])}, error.getMessage());",
                "    }",
            ]
            for error in domain
        ],
        [
            [
                "",
                f"    // TODO: the controllers throw {error['name']}, but the input does not say its package. Import it and add:",
                f"    // @ExceptionHandler({error['name']}.class)",
                f"    // ResponseEntity<ProblemDetail> {lower_first(error['name'])}({error['name']} error) {{",
                f"    //     return problem(HttpStatus.{_ERROR_STATUS[error['kind']]['status']}, {quoted(_ERROR_STATUS[error['kind']]['title'])}, error.getMessage());",
                "    // }",
            ]
            for error in plan["unplacedErrors"]
        ],
        "",
        "    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class,",
        "            MissingServletRequestParameterException.class, HandlerMethodValidationException.class})",
        "    ResponseEntity<ProblemDetail> badRequest(Exception error) {",
        '        return problem(HttpStatus.BAD_REQUEST, "The request is not valid",',
        '                "Malformed JSON, a value of the wrong type, an unknown field or a missing value");',
        "    }",
        "",
        "    @ExceptionHandler(MethodArgumentNotValidException.class)",
        "    ResponseEntity<ProblemDetail> invalid(MethodArgumentNotValidException error) {",
        '        return problem(HttpStatus.UNPROCESSABLE_CONTENT, "The values break a rule", "Some values of the body break a rule of its type");',
        "    }",
        "",
        "    @ExceptionHandler(Exception.class)",
        "    ResponseEntity<ProblemDetail> unexpected(Exception error) throws Exception {",
        "        // Spring answers its own errors (no route, wrong method) and those of Spring Security (401, 403)",
        "        if (error instanceof ErrorResponse || error instanceof AccessDeniedException || error instanceof AuthenticationException) {"
        if security
        else "        if (error instanceof ErrorResponse) {",
        "            throw error;",
        "        }",
        '        LOG.error("Unexpected error", error);',
        '        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "Something went wrong on the server", "The error was logged");',
        "    }",
        "}",
    )
    return {"path": _source_path(pkg, "ApiErrors"), "content": file_text(content)}


def patch_class(plan: dict) -> str | None:
    """Where DB2CRUD's `Patch` lives, when a body of the plan has a field of it (decision 33): `app.common.Patch`;
    `Patch` alone when the input does not say; None when no body uses it."""
    if not any(re.match(r"^Patch\b", field["type"] or "") for type_ in plan["types"] for field in type_["fields"]):
        return None
    module = (plan["locations"].get("Patch") or {}).get("module") or plan["modules"].get("Patch") or ""
    if module:
        return f"{module}.Patch"
    return next((line for line in plan["imports"] if line.endswith(".Patch")), "Patch")


def _patch_file(pkg: str, patch: str) -> dict:
    """Reads a field of an update into a DB2CRUD `Patch`, so Jackson can build the bodies that use it."""
    own = "." in patch and patch[: patch.rindex(".")] != pkg
    return {
        "path": _source_path(pkg, "PatchJson"),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                sorted(
                    lines(
                        own and f"import {patch};",
                        "import org.springframework.context.annotation.Bean;",
                        "import org.springframework.context.annotation.Configuration;",
                        "import tools.jackson.core.JsonParser;",
                        "import tools.jackson.databind.BeanProperty;",
                        "import tools.jackson.databind.DeserializationContext;",
                        "import tools.jackson.databind.JavaType;",
                        "import tools.jackson.databind.ValueDeserializer;",
                        "import tools.jackson.databind.module.SimpleModule;",
                    )
                ),
                patch == "Patch" and "// TODO: the input does not say where Patch lives: import it here.",
                "",
                _java_doc(
                    "Reads a field of an update into a Patch: a field that comes, even as null, is Patch.of(its value); one left out\nstays null, which the services take as absent."
                ),
                "@Configuration",
                "public class PatchJson {",
                "",
                "    @Bean",
                '    @SuppressWarnings({"unchecked", "rawtypes"})',
                "    SimpleModule patchModule() {",
                '        SimpleModule module = new SimpleModule("Patch");',
                "        module.addDeserializer((Class) Patch.class, new PatchDeserializer(null));",
                "        return module;",
                "    }",
                "",
                "    /** The deserializer of one field, which knows the type its Patch holds. */",
                "    static final class PatchDeserializer extends ValueDeserializer<Patch<?>> {",
                "",
                "        private final JavaType held;",
                "",
                "        PatchDeserializer(JavaType held) {",
                "            this.held = held;",
                "        }",
                "",
                "        @Override",
                "        public ValueDeserializer<?> createContextual(DeserializationContext context, BeanProperty property) {",
                "            JavaType type = property != null ? property.getType() : context.getContextualType();",
                "            return new PatchDeserializer(type != null && type.containedTypeCount() > 0 ? type.containedType(0) : null);",
                "        }",
                "",
                "        @Override",
                "        public Patch<?> deserialize(JsonParser parser, DeserializationContext context) {",
                "            return Patch.of(held == null ? context.readValue(parser, Object.class) : context.readValue(parser, held));",
                "        }",
                "",
                "        @Override",
                "        public Patch<?> getNullValue(DeserializationContext context) {",
                "            return Patch.of(null);",
                "        }",
                "    }",
                "}",
            ]
        ),
    }


def _error_page_file(pkg: str) -> dict:
    """The answer to what fails before an endpoint is reached (an address the API does not have, a method it does not
    take, a request the server refuses): a problem detail too, instead of Spring Boot's own error page."""

    def answer(status: str, name: str) -> str:
        return f"            case {status} -> problem(status, {quoted(ANSWERS[name]['title'])}, {quoted(ANSWERS[name]['detail'])});"

    return {
        "path": _source_path(pkg, "ApiErrorPage"),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                "import jakarta.servlet.RequestDispatcher;",
                "import jakarta.servlet.http.HttpServletRequest;",
                "import org.springframework.boot.webmvc.error.ErrorController;",
                "import org.springframework.http.HttpStatus;",
                "import org.springframework.http.MediaType;",
                "import org.springframework.http.ProblemDetail;",
                "import org.springframework.http.ResponseEntity;",
                "import org.springframework.web.bind.annotation.RequestMapping;",
                "import org.springframework.web.bind.annotation.RestController;",
                "",
                _java_doc(
                    "What fails before an endpoint is reached (an address the API does not have, a method it does not take, a request\nthe server refuses) answered as a problem detail too, in place of Spring Boot's own error page."
                ),
                "@RestController",
                "public class ApiErrorPage implements ErrorController {",
                "",
                '    @RequestMapping("/error")',
                "    ResponseEntity<ProblemDetail> error(HttpServletRequest request) {",
                "        Object code = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);",
                "        HttpStatus found = HttpStatus.resolve(code instanceof Integer value ? value : 500);",
                "        HttpStatus status = found == null ? HttpStatus.INTERNAL_SERVER_ERROR : found;",
                "        return switch (status.value()) {",
                answer("404", "notFound"),
                answer("405", "method"),
                answer("413", "tooLarge"),
                "            default -> status.is5xxServerError()",
                f"                    ? problem(status, {quoted(ANSWERS['unexpected']['title'])}, {quoted(ANSWERS['unexpected']['detail'])})",
                f"                    : problem(status, {quoted(ANSWERS['badRequest']['title'])}, {quoted(ANSWERS['badRequest']['detail'])});",
                "        };",
                "    }",
                "",
                "    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String detail) {",
                "        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);",
                "        body.setTitle(title);",
                "        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);",
                "    }",
                "}",
            ]
        ),
    }


def _guard_file(pkg: str) -> dict:
    return {
        "path": _source_path(pkg, "HttpGuardFilter"),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                "import jakarta.servlet.FilterChain;",
                "import jakarta.servlet.ServletException;",
                "import jakarta.servlet.http.HttpServletRequest;",
                "import jakarta.servlet.http.HttpServletResponse;",
                "import java.io.IOException;",
                "import org.springframework.stereotype.Component;",
                "import org.springframework.web.filter.OncePerRequestFilter;",
                "",
                _java_doc(
                    "Guards every request: refuses a body larger than MAX_BODY_BYTES with 413, and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer). A body sent without its length (chunked) is limited by\nthe server: set server.tomcat.max-swallow-size to the same value."
                ),
                "@Component",
                "public class HttpGuardFilter extends OncePerRequestFilter {",
                "",
                f"    static final long MAX_BODY_BYTES = {MAX_BODY_BYTES};",
                "",
                "    @Override",
                "    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)",
                "            throws ServletException, IOException {",
                '        response.setHeader("X-Content-Type-Options", "nosniff");',
                '        response.setHeader("X-Frame-Options", "DENY");',
                '        response.setHeader("Cache-Control", "no-store");',
                '        response.setHeader("Referrer-Policy", "no-referrer");',
                "        if (request.getContentLengthLong() > MAX_BODY_BYTES) {",
                "            response.setStatus(413);",
                '            response.setContentType("application/problem+json");',
                f"            response.getWriter().write({_problem_json(413, 'The body is too large', f'The body may have {MAX_BODY_BYTES} bytes at most')});",
                "            return;",
                "        }",
                "        chain.doFilter(request, response);",
                "    }",
                "}",
            ]
        ),
    }


def _open_routes(plan: dict) -> list[dict]:
    """The routes anyone may call: the public endpoints, and the ones the controllers serve with their own HTTP."""
    return [
        endpoint
        for resource in plan["resources"]
        for endpoint in resource["endpoints"]
        if endpoint["declared"] or endpoint["access"] == "public"
    ]


def _security_files(plan: dict, pkg: str) -> list[dict]:
    if plan["settings"]["auth"] == "none":
        return []
    jwt = plan["settings"]["auth"] == "jwt"
    files: list[dict] = []
    if not jwt:
        files.append(
            {
                "path": _source_path(pkg, "ApiKeyFilter"),
                "content": file_text(
                    [
                        f"package {pkg};",
                        "",
                        "import jakarta.servlet.FilterChain;",
                        "import jakarta.servlet.ServletException;",
                        "import jakarta.servlet.http.HttpServletRequest;",
                        "import jakarta.servlet.http.HttpServletResponse;",
                        "import java.io.IOException;",
                        "import java.nio.charset.StandardCharsets;",
                        "import java.security.MessageDigest;",
                        "import java.util.Arrays;",
                        "import java.util.List;",
                        "import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;",
                        "import org.springframework.security.core.context.SecurityContextHolder;",
                        "import org.springframework.web.filter.OncePerRequestFilter;",
                        "",
                        _java_doc(
                            "API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is."
                        ),
                        "public class ApiKeyFilter extends OncePerRequestFilter {",
                        "",
                        "    private final List<String> keys;",
                        "",
                        "    public ApiKeyFilter(String keys) {",
                        '        this.keys = Arrays.stream(keys.split(",")).map(String::trim).filter(key -> !key.isEmpty()).toList();',
                        "    }",
                        "",
                        "    /** Compares in constant time, so the answer time says nothing about the key. */",
                        "    private static boolean same(String a, String b) {",
                        "        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));",
                        "    }",
                        "",
                        "    @Override",
                        "    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)",
                        "            throws ServletException, IOException {",
                        '        String key = request.getHeader("X-API-Key");',
                        "        if (key != null && keys.stream().anyMatch(valid -> same(key, valid))) {",
                        "            SecurityContextHolder.getContext().setAuthentication(",
                        '                    UsernamePasswordAuthenticationToken.authenticated("api-key", null, List.of()));',
                        "        }",
                        "        chain.doFilter(request, response);",
                        "    }",
                        "}",
                    ]
                ),
            }
        )
    unauthorized = _problem_json(401, "No valid credentials", "Missing or invalid credentials")
    forbidden = _problem_json(403, "The credentials do not allow it", "The credentials do not allow this operation")
    imports = sorted(
        lines(
            jwt and "import java.nio.charset.StandardCharsets;",
            jwt and "import java.util.ArrayList;",
            jwt and "import java.util.List;",
            jwt and "import javax.crypto.spec.SecretKeySpec;",
            "import jakarta.servlet.http.HttpServletResponse;",
            "import java.io.IOException;",
            "import org.springframework.beans.factory.annotation.Value;",
            "import org.springframework.context.annotation.Bean;",
            "import org.springframework.context.annotation.Configuration;",
            "import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;",
            "import org.springframework.security.config.annotation.web.builders.HttpSecurity;",
            "import org.springframework.security.config.http.SessionCreationPolicy;",
            jwt
            and [
                "import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;",
                "import org.springframework.security.oauth2.core.OAuth2Error;",
                "import org.springframework.security.oauth2.core.OAuth2TokenValidator;",
                "import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;",
                "import org.springframework.security.oauth2.jose.jws.MacAlgorithm;",
                "import org.springframework.security.oauth2.jwt.BadJwtException;",
                "import org.springframework.security.oauth2.jwt.Jwt;",
                "import org.springframework.security.oauth2.jwt.JwtClaimValidator;",
                "import org.springframework.security.oauth2.jwt.JwtDecoder;",
                "import org.springframework.security.oauth2.jwt.JwtValidators;",
                "import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;",
                "import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;",
                "import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;",
            ],
            not jwt and "import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;",
            "import org.springframework.http.HttpMethod;",
            "import org.springframework.security.web.SecurityFilterChain;",
        )
    )
    files.append(
        {
            "path": _source_path(pkg, "SecurityConfig"),
            "content": file_text(
                [
                    f"package {pkg};",
                    "",
                    imports,
                    "",
                    _java_doc(
                        'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Each endpoint says who may call it with @PreAuthorize. CORS stays closed: no other origin may call it.'
                        if jwt
                        else "API key authentication (see ApiKeyFilter). Each endpoint says who may call it with @PreAuthorize. CORS stays\nclosed: no other origin may call it."
                    ),
                    "@Configuration",
                    "@EnableMethodSecurity",
                    "public class SecurityConfig {",
                    "",
                    "    @Bean",
                    "    SecurityFilterChain apiSecurity(HttpSecurity http"
                    + (", JwtDecoder decoder" if jwt else ', @Value("${app.api-keys:}") String keys')
                    + ") throws Exception {",
                    "        http.csrf(csrf -> csrf.disable())",
                    "                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))",
                    "                // Anything but the open routes needs credentials before its body is read; @PreAuthorize checks the roles",
                    "                .authorizeHttpRequests(requests -> requests",
                    [
                        f"                        .requestMatchers(HttpMethod.{endpoint['method']}, {quoted(endpoint['fullPath'])}).permitAll()"
                        for endpoint in _open_routes(plan)
                    ],
                    '                        .requestMatchers("/error").permitAll()',
                    "                        .anyRequest().authenticated())",
                    "                .exceptionHandling(errors -> errors",
                    f"                        .authenticationEntryPoint((request, response, error) -> write(response, 401, {unauthorized}))",
                    f"                        .accessDeniedHandler((request, response, error) -> write(response, 403, {forbidden})))",
                    [
                        "                .oauth2ResourceServer(server -> server",
                        f"                        .authenticationEntryPoint((request, response, error) -> write(response, 401, {unauthorized}))",
                        "                        .jwt(token -> token.decoder(decoder).jwtAuthenticationConverter(roles())));",
                    ]
                    if jwt
                    else "                .addFilterBefore(new ApiKeyFilter(keys), AnonymousAuthenticationFilter.class);",
                    "        return http.build();",
                    "    }",
                    jwt
                    and [
                        "",
                        '    /** Roles from the "roles" claim, as ROLE_<name> authorities for hasAnyRole(...). */',
                        "    private static JwtAuthenticationConverter roles() {",
                        "        JwtGrantedAuthoritiesConverter authorities = new JwtGrantedAuthoritiesConverter();",
                        '        authorities.setAuthoritiesClaimName("roles");',
                        '        authorities.setAuthorityPrefix("ROLE_");',
                        "        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();",
                        "        converter.setJwtGrantedAuthoritiesConverter(authorities);",
                        "        return converter;",
                        "    }",
                        "",
                        "    /** Verifies the signature, the expiry (required), and the audience and issuer when they are configured.",
                        "     * Without JWT_SECRET, every token is rejected. */",
                        "    @Bean",
                        '    JwtDecoder jwtDecoder(@Value("${app.jwt.secret:}") String secret, @Value("${app.jwt.audience:}") String audience,',
                        '            @Value("${app.jwt.issuer:}") String issuer) {',
                        "        if (secret.isEmpty()) {",
                        "            return token -> {",
                        '                throw new BadJwtException("JWT_SECRET is not configured");',
                        "            };",
                        "        }",
                        '        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"))',
                        "                .macAlgorithm(MacAlgorithm.HS256)",
                        "                .build();",
                        "        OAuth2TokenValidator<Jwt> expiry = token -> token.getExpiresAt() != null",
                        "                ? OAuth2TokenValidatorResult.success()",
                        '                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "The token has no expiry", null));',
                        "        List<OAuth2TokenValidator<Jwt>> validators = new ArrayList<>(",
                        "                List.of(issuer.isEmpty() ? JwtValidators.createDefault() : JwtValidators.createDefaultWithIssuer(issuer), expiry));",
                        "        if (!audience.isEmpty()) {",
                        '            validators.add(new JwtClaimValidator<List<String>>("aud", values -> values != null && values.contains(audience)));',
                        "        }",
                        "        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(validators));",
                        "        return decoder;",
                        "    }",
                    ],
                    "",
                    "    private static void write(HttpServletResponse response, int status, String body) throws IOException {",
                    "        response.setStatus(status);",
                    '        response.setContentType("application/problem+json");',
                    "        response.getWriter().write(body);",
                    "    }",
                    "}",
                ]
            ),
        }
    )
    return files


def _beans_file(plan: dict, pkg: str) -> dict | None:
    """The controllers as beans, built with their dependencies, when CRUD2Controller did not register them."""
    if plan["container"] == "spring":
        return None
    used: list[str] = []
    for resource in plan["resources"]:
        used.append(resource["controller"])
        for dependency in resource["dependencies"]:
            used.extend(_type_names(dependency["type"]))
    return {
        "path": _source_path(pkg, "ControllerBeans"),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                sorted(
                    lines(
                        _imports_for(dict.fromkeys(used), pkg, plan),
                        "import org.springframework.context.annotation.Bean;",
                        "import org.springframework.context.annotation.Configuration;",
                    )
                ),
                "",
                _java_doc(
                    "The controllers as Spring beans, so the endpoints receive them. Each one is built with what its constructor\ntakes, which Spring finds among your beans: register them (@Service, @Repository) if they are not yet."
                ),
                "@Configuration",
                "public class ControllerBeans {",
                [
                    [
                        "",
                        "    @Bean",
                        f"    {resource['controller']} {lower_first(resource['controller'])}({', '.join(f'{dependency["type"]} {dependency["name"]}' for dependency in resource['dependencies'])}) {{",
                        f"        return new {resource['controller']}({', '.join(dependency['name'] for dependency in resource['dependencies'])});",
                        "    }",
                    ]
                    for resource in plan["resources"]
                ],
                "}",
            ]
        ),
    }


# A JSON string one byte over the limit, as Java writes it in a test
_TOO_LARGE = r'"\"" + "a".repeat((int) HttpGuardFilter.MAX_BODY_BYTES) + "\""'


def _sample_body(endpoint: dict, plan: dict) -> str:
    return to_json(body_sample(endpoint, plan))


def _matcher(type_: str | None) -> str:
    """Mockito's matcher for an argument of a type: primitives need their own."""
    return {
        "long": "anyLong()",
        "int": "anyInt()",
        "short": "anyShort()",
        "double": "anyDouble()",
        "float": "anyFloat()",
        "boolean": "anyBoolean()",
    }.get(type_ or "", "any()")


def _test_file(resource: dict, plan: dict, pkg: str) -> dict:
    name = f"{endpoints_class(resource)}Test"
    field = lower_first(resource["controller"])
    auth = plan["settings"]["auth"]
    credentials = (
        f'.header("X-API-Key", {quoted(TEST_API_KEY)})'
        if auth == "apiKey"
        else '.header("Authorization", "Bearer " + token())'
        if auth == "jwt"
        else ""
    )
    tests: list = []
    for endpoint in written_endpoints(resource["endpoints"]):
        verb = endpoint["method"].lower()
        url = quoted(sample_url(endpoint))
        body = quoted(_sample_body(endpoint, plan)) if endpoint["body"] else None
        content = f".contentType(MediaType.APPLICATION_JSON).content({body})" if body is not None else ""

        def request(given_body, with_credentials: bool = True, verb=verb, url=url, endpoint=endpoint) -> str:
            sent = f".contentType(MediaType.APPLICATION_JSON).content({given_body})" if given_body is not None else ""
            given_credentials = credentials if with_credentials and endpoint["access"] != "public" else ""
            return f"mvc.perform({verb}({url}){sent}{given_credentials})"

        tests += [
            "",
            "    @Test",
            f"    void {endpoint['name']}Answers{endpoint['status']}() throws Exception {{",
            f"        {request(body)}",
            f"                .andExpect(status().is({endpoint['status']}));",
            "    }",
        ]
        page = page_check(endpoint)
        if page:
            # A long parameter takes a long literal, so Mockito matches the boxed value
            expected = [
                f"{page['expected'][index]}{'L' if re.fullmatch(r'long|Long', value['type'] or '') else ''}"
                for index, value in enumerate(endpoint["arguments"])
            ]
            page_credentials = credentials if endpoint["access"] != "public" else ""
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}KeepsAPageWithinItsLimits() throws Exception {{",
                f"        mvc.perform({verb}({quoted(page['url'])}){page_credentials})",
                f"                .andExpect(status().is({endpoint['status']}));",
                f"        verify({field}).{endpoint['operation']}({', '.join(expected)});",
                "    }",
            ]
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            args = ", ".join(_matcher(value["type"]) for value in endpoint["arguments"])
            code = _ERROR_STATUS[error["kind"]]["code"]
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}Answers{code}On{error['name']}() throws Exception {{",
                f"        doThrow({error['name']}.class).when({field}).{endpoint['operation']}({args});",
                f"        {request(body)}",
                f"                .andExpect(status().is({code}));",
                "    }",
            ]
        if endpoint["body"] and plan["settings"]["validation"] != "none":
            unknown = {**body_sample(endpoint, plan), "unknownField": True}
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsAnUnknownField() throws Exception {{",
                f"        {request(quoted(to_json(unknown)))}",
                "                .andExpect(status().isBadRequest());",
                "    }",
            ]
        # @Valid checks the rules the DTO declares: only a body of a type of the input carries them
        broken = (
            broken_field(endpoint, plan)
            if plan["settings"]["validation"] == "rules" and endpoint["body"] and "type" in endpoint["body"]
            else None
        )
        if broken:
            breaking = {**body_sample(endpoint, plan), broken["name"]: broken["value"]}
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsAValueThatBreaksARule() throws Exception {{",
                f"        {request(quoted(to_json(breaking)))}",
                "                .andExpect(status().is(422));",
                "    }",
            ]
        if endpoint["body"]:
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsMalformedJson() throws Exception {{",
                f"        {request(quoted('{"unclosed": '))}",
                "                .andExpect(status().isBadRequest());",
                "    }",
            ]
        if endpoint["access"] != "public":
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}NeedsCredentials() throws Exception {{",
                f"        {request(body, False)}",
                "                .andExpect(status().isUnauthorized());",
                "    }",
            ]
        if endpoint["access"] != "public" and auth == "apiKey":
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsAWrongKey() throws Exception {{",
                f'        mvc.perform({verb}({url}){content}.header("X-API-Key", "wrong-key"))',
                "                .andExpect(status().isUnauthorized());",
                "    }",
            ]
        if endpoint["access"] == "roles" and auth == "jwt":
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}NeedsItsRole() throws Exception {{",
                f'        mvc.perform({verb}({url}){content}.header("Authorization", "Bearer " + token("someone-else")))',
                "                .andExpect(status().isForbidden());",
                "    }",
            ]
        if endpoint["access"] != "public" and auth == "jwt":
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsAnExpiredToken() throws Exception {{",
                f'        mvc.perform({verb}({url}){content}.header("Authorization", "Bearer " + expiredToken()))',
                "                .andExpect(status().isUnauthorized());",
                "    }",
            ]
        if endpoint["body"]:
            tests += [
                "",
                "    @Test",
                f"    void {endpoint['name']}RejectsATooLargeBody() throws Exception {{",
                f"        {request(_TOO_LARGE)}",
                "                .andExpect(status().isPayloadTooLarge());",
                "    }",
            ]
    code = "\n".join(lines(*tests))
    roles = list(dict.fromkeys(role for endpoint in resource["endpoints"] for role in endpoint["roles"]))
    properties = (
        f'"app.api-keys={TEST_API_KEY}"'
        if auth == "apiKey"
        else f'"app.jwt.secret={TEST_JWT_SECRET}"'
        if auth == "jwt"
        else None
    )
    static_imports = sorted(
        lines(
            "anyLong()" in code and "import static org.mockito.ArgumentMatchers.anyLong;",
            "anyInt()" in code and "import static org.mockito.ArgumentMatchers.anyInt;",
            "anyShort()" in code and "import static org.mockito.ArgumentMatchers.anyShort;",
            "anyDouble()" in code and "import static org.mockito.ArgumentMatchers.anyDouble;",
            "anyFloat()" in code and "import static org.mockito.ArgumentMatchers.anyFloat;",
            "anyBoolean()" in code and "import static org.mockito.ArgumentMatchers.anyBoolean;",
            "any()" in code and "import static org.mockito.ArgumentMatchers.any;",
            "doThrow(" in code and "import static org.mockito.Mockito.doThrow;",
            "verify(" in code and "import static org.mockito.Mockito.verify;",
            [
                f"import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.{verb};"
                for verb in ("delete", "get", "patch", "post", "put")
                if f"perform({verb}(" in code
            ],
            "import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;",
            auth != "none"
            and "import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;",
        )
    )
    imports = sorted(
        lines(
            _imports_for(
                dict.fromkeys(
                    [
                        *(item["controller"] for item in plan["resources"]),
                        *(error["name"] for error in plan["errors"] if f"{error['name']}.class" in code),
                    ]
                ),
                pkg,
                plan,
            ),
            auth == "jwt"
            and [
                "import com.nimbusds.jose.JWSAlgorithm;",
                "import com.nimbusds.jose.JWSHeader;",
                "import com.nimbusds.jose.crypto.MACSigner;",
                "import com.nimbusds.jwt.JWTClaimsSet;",
                "import com.nimbusds.jwt.SignedJWT;",
                "import java.nio.charset.StandardCharsets;",
                "import java.util.Date;",
                "import java.util.List;",
            ],
            "import org.junit.jupiter.api.BeforeEach;",
            "import org.junit.jupiter.api.Test;",
            "import org.springframework.beans.factory.annotation.Autowired;",
            "import org.springframework.boot.test.context.SpringBootTest;",
            "MediaType." in code and "import org.springframework.http.MediaType;",
            "import org.springframework.test.context.bean.override.mockito.MockitoBean;",
            "import org.springframework.test.web.servlet.MockMvc;",
            "import org.springframework.test.web.servlet.setup.MockMvcBuilders;",
            "import org.springframework.web.context.WebApplicationContext;",
        )
    )
    return {
        "path": _source_path(pkg, name, True),
        "content": file_text(
            [
                f"package {pkg};",
                "",
                static_imports,
                "",
                imports,
                "",
                _java_doc(
                    f"Tests of the endpoints of {resource['resource']} over a fake {resource['controller']}: each status, each domain error,\nthe body checks and who may call them. Written by Controller2API."
                ),
                f"@SpringBootTest(properties = {properties})" if properties else "@SpringBootTest",
                f"class {name} {{",
                "",
                "    @Autowired",
                "    private WebApplicationContext context;",
                "",
                "    @MockitoBean",
                f"    private {resource['controller']} {field};",
                [
                    [
                        "",
                        f"    /** Faked too, so the application starts without what {item['controller']} needs. */",
                        "    @MockitoBean",
                        f"    private {item['controller']} {lower_first(item['controller'])};",
                    ]
                    for item in plan["resources"]
                    if item["controller"] != resource["controller"]
                ],
                "",
                "    private MockMvc mvc;",
                "",
                "    @BeforeEach",
                "    void setUp() {",
                "        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(new HttpGuardFilter()).build();"
                if auth == "none"
                else "        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(new HttpGuardFilter()).apply(springSecurity()).build();",
                "    }",
                auth == "jwt"
                and [
                    "",
                    f"    /** A token signed with the tests' secret, valid for a minute, with {'the roles of these endpoints' if roles else 'no roles'}. */",
                    "    private static String token(String... roles) throws Exception {",
                    "        return sign(new Date(System.currentTimeMillis() + 60_000), roles);",
                    "    }",
                    "",
                    bool(roles)
                    and [
                        "    private static String token() throws Exception {",
                        f"        return token({', '.join(quoted(role) for role in roles)});",
                        "    }",
                        "",
                    ],
                    "    private static String expiredToken() throws Exception {",
                    "        return sign(new Date(System.currentTimeMillis() - 60_000));",
                    "    }",
                    "",
                    "    private static String sign(Date expiry, String... roles) throws Exception {",
                    '        JWTClaimsSet claims = new JWTClaimsSet.Builder().subject("test").expirationTime(expiry).claim("roles", List.of(roles)).build();',
                    "        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), claims);",
                    f"        jwt.sign(new MACSigner({quoted(TEST_JWT_SECRET)}.getBytes(StandardCharsets.UTF_8)));",
                    "        return jwt.serialize();",
                    "    }",
                ],
                tests,
                "}",
            ]
        ),
    }


# The minimal application, when the user has none (decision 21)


def _pom_file(plan: dict, pkg: str) -> dict:
    def dependency(group: str, artifact: str, scope: str | None = None) -> list:
        return [
            "        <dependency>",
            f"            <groupId>{group}</groupId>",
            f"            <artifactId>{artifact}</artifactId>",
            scope and f"            <scope>{scope}</scope>",
            "        </dependency>",
        ]

    auth = plan["settings"]["auth"]
    return {
        "path": "pom.xml",
        "content": file_text(
            [
                '<?xml version="1.0" encoding="UTF-8"?>',
                "<!-- Maven build of the HTTP layer written by Controller2API, with the minimal Spring Boot application. -->",
                '<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
                '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
                "    <modelVersion>4.0.0</modelVersion>",
                "",
                "    <parent>",
                "        <groupId>org.springframework.boot</groupId>",
                "        <artifactId>spring-boot-starter-parent</artifactId>",
                f"        <version>{SPRING_BOOT_VERSION}</version>",
                "        <relativePath/>",
                "    </parent>",
                "",
                f"    <groupId>{pkg}</groupId>",
                "    <artifactId>api</artifactId>",
                "    <version>0.1.0</version>",
                "    <description>REST API of the controllers, written by Controller2API</description>",
                "",
                "    <properties>",
                "        <java.version>21</java.version>",
                "    </properties>",
                "",
                "    <dependencies>",
                dependency("org.springframework.boot", "spring-boot-starter-webmvc"),
                dependency("org.springframework.boot", "spring-boot-starter-validation"),
                auth != "none" and dependency("org.springframework.boot", "spring-boot-starter-security"),
                auth == "jwt" and dependency("org.springframework.boot", "spring-boot-starter-oauth2-resource-server"),
                dependency("org.springframework.boot", "spring-boot-starter-webmvc-test", "test"),
                auth != "none" and dependency("org.springframework.security", "spring-security-test", "test"),
                "    </dependencies>",
                "",
                "    <build>",
                "        <plugins>",
                "            <plugin>",
                "                <groupId>org.springframework.boot</groupId>",
                "                <artifactId>spring-boot-maven-plugin</artifactId>",
                "            </plugin>",
                "        </plugins>",
                "    </build>",
                "</project>",
            ]
        ),
    }


def _properties_lines(plan: dict) -> list:
    return [
        plan["settings"]["validation"] != "none"
        and [
            "# Unknown fields in a request body are an error, as openapi.json describes",
            "spring.jackson.deserialization.fail-on-unknown-properties=true",
        ],
        "# A body sent without its length is cut at the same size HttpGuardFilter allows",
        f"server.tomcat.max-swallow-size={MAX_BODY_BYTES}",
        "# Errors never show internal details",
        "server.error.include-stacktrace=never",
        "server.error.include-message=never",
    ]


def _application_files(plan: dict, pkg: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    return [
        _pom_file(plan, pkg),
        {
            "path": _source_path(pkg, "Application"),
            "content": file_text(
                [
                    f"package {pkg};",
                    "",
                    "import org.springframework.boot.SpringApplication;",
                    "import org.springframework.boot.autoconfigure.SpringBootApplication;",
                    "",
                    _java_doc(
                        "Starts the API. Written by Controller2API: the minimal Spring Boot application around the HTTP layer."
                    ),
                    "@SpringBootApplication",
                    "public class Application {",
                    "",
                    "    public static void main(String[] args) {",
                    "        SpringApplication.run(Application.class, args);",
                    "    }",
                    "}",
                ]
            ),
        },
        {
            "path": "src/main/resources/application.properties",
            "content": file_text(
                [
                    "server.port=${PORT:8080}",
                    "",
                    _properties_lines(plan),
                    auth == "apiKey"
                    and [
                        "",
                        "# Accepted API keys, separated by commas (environment variable API_KEYS)",
                        "app.api-keys=${API_KEYS:}",
                    ],
                    auth == "jwt"
                    and [
                        "",
                        "# Secret, audience and issuer of the tokens (environment variables JWT_SECRET, JWT_AUDIENCE, JWT_ISSUER)",
                        "app.jwt.secret=${JWT_SECRET:}",
                        "app.jwt.audience=${JWT_AUDIENCE:}",
                        "app.jwt.issuer=${JWT_ISSUER:}",
                    ],
                ]
            ),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
                    "",
                    "# Port the API listens on",
                    "PORT=8080",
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
        {"path": ".gitignore", "content": file_text(["target/", ".env", "*.log", ".idea/", ".vscode/"])},
    ]


def spring_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    auth = plan["settings"]["auth"]
    return lines(
        "Dependencies: `spring-boot-starter-webmvc` and `spring-boot-starter-validation`"
        + (", `spring-boot-starter-security`" if auth != "none" else "")
        + (", `spring-boot-starter-oauth2-resource-server`" if auth == "jwt" else "")
        + "; for the tests, `spring-boot-starter-webmvc-test`"
        + (" and `spring-security-test`" if auth != "none" else "")
        + ".",
        plan["settings"]["validation"] != "none"
        and "In `application.properties`: `spring.jackson.deserialization.fail-on-unknown-properties=true`, so an unknown field is an error.",
        "`ApiErrorPage` answers `/error`: if your application has an `ErrorController` of its own, keep only one of them.",
        f"In `application.properties`: `server.tomcat.max-swallow-size={MAX_BODY_BYTES}`, `server.error.include-stacktrace=never` and `server.error.include-message=never`.",
        auth == "apiKey"
        and "In `application.properties`: `app.api-keys=${API_KEYS:}`, and the keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "In `application.properties`: `app.jwt.secret=${JWT_SECRET:}`, `app.jwt.audience=${JWT_AUDIENCE:}` and `app.jwt.issuer=${JWT_ISSUER:}`.",
    )


def write_spring_boot(plan: dict) -> list[dict]:
    """Writes the Spring Boot HTTP layer of a plan."""
    pkg = _base_package(plan)
    # A controller that serves all its routes itself needs no endpoints class
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    files = [
        *(_endpoints_file(resource, plan, pkg) for resource in written),
        _errors_file(plan, pkg),
        _error_page_file(pkg),
        _guard_file(pkg),
        *([_patch_file(pkg, patch_class(plan))] if patch_class(plan) else []),
        *_security_files(plan, pkg),
    ]
    beans = _beans_file(plan, pkg)
    if beans:
        files.append(beans)
    files += [_test_file(resource, plan, pkg) for resource in written]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, pkg)
    return files
