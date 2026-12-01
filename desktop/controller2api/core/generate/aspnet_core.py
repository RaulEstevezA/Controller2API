"""The HTTP layer in ASP.NET Core 10 (minimal APIs): per controller, an interface of the operations the endpoints call
with an adapter that calls the controller (decision 14), so the tests can stand a fake in for it; the endpoints, with
who may call each one; the domain errors as problem details; a guard with the body limit and the security headers;
the authentication (an API key, or a JWT with JwtBearer) and xUnit tests over TestServer (decision 26). Without an
application, a minimal one is written too (decision 21) (web: core/generate/aspnetCore.ts)."""

from __future__ import annotations

import re

from .samples import (
    ANSWERS,
    ERROR_ANSWERS,
    MAX_BODY_BYTES,
    TEST_API_KEY,
    TEST_JWT_SECRET,
    broken_field,
    page_check,
    sample_body,
    sample_url,
    upper_first,
    written_endpoints,
)
from .text import file_text, lines, quoted, to_json

DOTNET_VERSION = "net10.0"
_ASPNET_PACKAGES = "10.0.*"


def _xml_doc(text: str, indent: str = "") -> str:
    escaped = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return f"{indent}/// <summary>{escaped}</summary>"


def _namespaces(plan: dict) -> dict:
    """The namespace of the controllers, and the one of the layer beside it (`Shop.Controllers` → `Shop.Http`)."""
    first = plan["resources"][0] if plan["resources"] else None
    controllers = (first and first.get("module")) or plan["modules"].get(first["controller"] if first else "") or "App"
    parts = controllers.split(".")
    layer = ".".join([*parts[:-1], "Http"]) if len(parts) > 1 else f"{controllers}.Http"
    return {"controllers": controllers, "layer": layer}


def _project_folder(plan: dict) -> str:
    """The folder of the controllers' project (`src/Shop/Controllers/OrderController.cs` → `src/Shop`), or the root."""
    first = plan["resources"][0]["controller"] if plan["resources"] else ""
    file = (plan["locations"].get(first) or {}).get("file")
    if not file:
        return ""
    parts = file.split("/")[:-1]
    return "/".join(parts[:-1])


def _in_folder(folder: str, path: str) -> str:
    return path if folder == "" else f"{folder}/{path}"


def _project_name(plan: dict) -> str:
    """The name of the project file: the folder's (`src/Shop` → `Shop.csproj`), else the first part of the namespace."""
    folder = _project_folder(plan)
    return _namespaces(plan)["controllers"].split(".")[0] if folder == "" else folder.split("/")[-1]


def _usings_for(plan: dict, names, own: str) -> list[str]:
    """The `using` lines a file needs for names of the input outside its namespace."""
    found: set[str] = set()
    for text in names:
        for name in re.findall(r"[A-Za-z_]\w*", text or "", re.ASCII):
            module = plan["modules"].get(name)
            if module and module != own:
                found.add(module)
    return [f"using {module};" for module in sorted(found)]


def _operations_interface(resource: dict) -> str:
    return f"I{upper_first(resource['resource'])}Operations"


def _operations_class(resource: dict) -> str:
    return f"{upper_first(resource['resource'])}Operations"


def _endpoints_class(resource: dict) -> str:
    return f"{upper_first(resource['resource'])}Endpoints"


def _body_record(endpoint: dict) -> str:
    return f"{upper_first(endpoint['name'])}Body"


def _cs_type(value: dict) -> str:
    return value["type"] if value.get("type") is not None else "string"


def _is_task(returns: str | None) -> bool:
    """Whether a C# return type is a task (`Task`, `Task<T>`, `ValueTask<T>`)."""
    return re.match(r"^(Value)?Task\b", returns or "") is not None


def _operations_of(resource: dict) -> list[dict]:
    """The distinct operations of a resource's written endpoints, in order."""
    seen: set[str] = set()
    result = []
    for endpoint in written_endpoints(resource["endpoints"]):
        if endpoint["operation"] not in seen:
            seen.add(endpoint["operation"])
            result.append(endpoint)
    return result


def _signature(endpoint: dict) -> str:
    parameters = [
        f"{_cs_type(value)} {value['name']}{f' = {value["default"]}' if 'default' in value else ''}"
        for value in endpoint["arguments"]
    ]
    return f"{endpoint['returns'] or 'void'} {endpoint['operation']}({', '.join(parameters)})"


def _operations_file(resource: dict, plan: dict, folder: str, ns: str) -> dict:
    operations = _operations_of(resource)
    field = "_controller"
    return {
        "path": _in_folder(folder, f"Http/{_operations_class(resource)}.cs"),
        "content": file_text(
            [
                _usings_for(
                    plan,
                    [
                        resource["controller"],
                        *[
                            text
                            for endpoint in operations
                            for text in [endpoint["returns"], *map(_cs_type, endpoint["arguments"])]
                        ],
                    ],
                    ns,
                ),
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    f"What the endpoints of {resource['resource']} call: the operations of {resource['controller']}, so the tests can stand a fake in for it."
                ),
                f"public interface {_operations_interface(resource)}",
                "{",
                [
                    [_xml_doc(f"{endpoint['summary']}.", "    "), f"    {_signature(endpoint)};"]
                    for endpoint in operations
                ],
                "}",
                "",
                _xml_doc(
                    f"The operations of {resource['resource']}, each one calling {resource['controller']} as it is."
                ),
                f"public sealed class {_operations_class(resource)}({resource['controller']} controller) : {_operations_interface(resource)}",
                "{",
                f"    private readonly {resource['controller']} {field} = controller;",
                [
                    [
                        "",
                        f"    public {_signature(endpoint)} => {field}.{endpoint['operation']}({', '.join(value['name'] for value in endpoint['arguments'])});",
                    ]
                    for endpoint in operations
                ],
                "}",
            ]
        ),
    }


def _authorization(endpoint: dict, plan: dict) -> str:
    if plan["settings"]["auth"] == "none" or endpoint["access"] == "public":
        return ".AllowAnonymous()"
    if endpoint["access"] == "roles":
        return f".RequireAuthorization(policy => policy.RequireRole({', '.join(quoted(role) for role in endpoint['roles'])}))"
    return ".RequireAuthorization()"


def _mapping(endpoint: dict, resource: dict, plan: dict) -> list:
    parameters: list[str] = []
    call: list[str] = []
    body = endpoint["body"]
    for value in endpoint["arguments"]:
        type_ = _cs_type(value)
        if value["in"] == "path":
            parameters.append(f"{type_} {value['name']}")
            call.append(value["name"])
        elif value["in"] == "query" and value.get("page"):
            # A paging value left out is the method's default or a usual one, and a page never goes past its limits
            page = value["page"]
            parameters.append(
                f"[FromQuery(Name = {quoted(value['name'])})] {re.sub(r'\?$', '', type_)}? {value['name']}"
            )
            read = f"{value['name']} ?? {page['fallback']}"
            call.append(
                f"Math.Max({read}, {page['minimum']})"
                if page["maximum"] is None
                else f"Math.Clamp({read}, {page['minimum']}, {page['maximum']})"
            )
        elif value["in"] == "query":
            nullable = value["optional"] and not type_.endswith("?")
            parameters.append(
                f"[FromQuery(Name = {quoted(value['name'])})] {type_}{'?' if nullable else ''} {value['name']}"
            )
            call.append(f"{value['name']}!" if nullable else value["name"])
        elif body and "type" in body:
            parameters.append(f"[FromBody] {type_} {value['name']}")
            call.append(value["name"])
        else:
            call.append(f"body.{upper_first(value['name'])}")
    if body and "fields" in body:
        parameters.append(f"[FromBody] {_body_record(endpoint)} body")
    parameters.append(f"{_operations_interface(resource)} operations")
    task = _is_task(endpoint["returns"])
    invoke = f"{'await ' if task else ''}operations.{endpoint['operation']}({', '.join(call)})"
    answer = None
    if endpoint["response"]:
        answer = (
            f"Results.Ok({invoke})"
            if endpoint["status"] == 200
            else f"Results.Json({invoke}, statusCode: {endpoint['status']})"
        )
    verb = upper_first(endpoint["method"].lower())
    lambda_ = f"{'async ' if task else ''}({', '.join(parameters)})"
    return [
        "",
        f"        // {endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}.",
        endpoint["ownership"]
        and "        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        f"        app.Map{verb}({quoted(endpoint['fullPath'])}, {lambda_} => {answer})"
        if answer
        else [
            f"        app.Map{verb}({quoted(endpoint['fullPath'])}, {lambda_} =>",
            "        {",
            f"            {invoke};",
            "            return Results.NoContent();"
            if endpoint["status"] == 204
            else f"            return Results.StatusCode({endpoint['status']});",
            "        })",
        ],
        f"            .WithName({quoted(endpoint['name'])})",
        plan["settings"]["validation"] == "rules" and body is not None and "            .AddEndpointFilter<DtoRules>()",
        f"            {_authorization(endpoint, plan)};",
    ]


def _endpoints_file(resource: dict, plan: dict, folder: str, ns: str) -> dict:
    endpoints = written_endpoints(resource["endpoints"])
    maps = [_mapping(endpoint, resource, plan) for endpoint in endpoints]
    records = [
        [
            "",
            _xml_doc(
                f"The body of {endpoint['name']}: the values it passes to {resource['controller']}.{endpoint['operation']}."
            ),
            f"public sealed record {_body_record(endpoint)}({', '.join(f'{_cs_type(value)} {upper_first(value["name"])}' for value in endpoint['body']['fields'])});",
        ]
        for endpoint in endpoints
        if endpoint["body"] and "fields" in endpoint["body"]
    ]
    code = "\n".join(lines(*maps))
    return {
        "path": _in_folder(folder, f"Http/{_endpoints_class(resource)}.cs"),
        "content": file_text(
            [
                "[From" in code and "using Microsoft.AspNetCore.Mvc;",
                _usings_for(plan, [_cs_type(value) for endpoint in endpoints for value in endpoint["arguments"]], ns),
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    f"The HTTP endpoints of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers. Written by Controller2API."
                ),
                f"public static class {_endpoints_class(resource)}",
                "{",
                f"    public static IEndpointRouteBuilder Map{_endpoints_class(resource)}(this IEndpointRouteBuilder app)",
                "    {",
                maps,
                "        return app;",
                "    }",
                "}",
                records,
            ]
        ),
    }


def _problem_call(status: str, title: str, detail: str) -> str:
    """A problem detail written by the layer, as JSON."""
    return f"Problem.WriteAsync(context, {status}, {quoted(title)}, {detail})"


def _errors_file(plan: dict, folder: str, ns: str) -> dict:
    return {
        "path": _in_folder(folder, "Http/ApiErrors.cs"),
        "content": file_text(
            [
                "using System.Text.Json;",
                "using Microsoft.AspNetCore.Http;",
                _usings_for(plan, [error["name"] for error in plan["errors"]], ns),
                "",
                f"namespace {ns};",
                "",
                _xml_doc("Writes a problem detail (RFC 9457)."),
                "public static class Problem",
                "{",
                "    public static Task WriteAsync(HttpContext context, int status, string title, string detail)",
                "    {",
                "        context.Response.StatusCode = status;",
                '        context.Response.ContentType = "application/problem+json";',
                "        return context.Response.WriteAsync(JsonSerializer.Serialize(new { title, status, detail }));",
                "    }",
                "}",
                "",
                _xml_doc(
                    "Answers every error of the endpoints as a problem detail, with the status openapi.json describes: the domain errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal details."
                ),
                "public sealed class ApiErrors(RequestDelegate next, ILogger<ApiErrors> logger)",
                "{",
                "    public async Task InvokeAsync(HttpContext context)",
                "    {",
                "        try",
                "        {",
                "            await next(context);",
                "        }",
                [
                    [
                        f"        catch ({error['name']} error)",
                        "        {",
                        f"            await {_problem_call(str(ERROR_ANSWERS[error['kind']]['code']), ERROR_ANSWERS[error['kind']]['title'], 'error.Message')};",
                        "        }",
                    ]
                    for error in plan["errors"]
                ],
                [
                    f"        // TODO: the controllers throw {error['name']}, but the input does not say its namespace. Add its using and catch it with {ERROR_ANSWERS[error['kind']]['code']}."
                    for error in plan["unplacedErrors"]
                ],
                "        catch (BadHttpRequestException error)",
                "        {",
                "            // A body over the limit, a value of the path or the query that does not fit its type, JSON that cannot be read",
                "            if (error.StatusCode == StatusCodes.Status413PayloadTooLarge)",
                f"                await {_problem_call('413', ANSWERS['tooLarge']['title'], quoted(ANSWERS['tooLarge']['detail']))};",
                "            else",
                f"                await {_problem_call('400', ANSWERS['badRequest']['title'], quoted(ANSWERS['badRequest']['detail']))};",
                "        }",
                "        catch (JsonException)",
                "        {",
                f"            await {_problem_call('400', ANSWERS['badRequest']['title'], quoted(ANSWERS['badRequest']['detail']))};",
                "        }",
                "        catch (Exception error) when (!context.Response.HasStarted)",
                "        {",
                '            logger.LogError(error, "Unexpected error");',
                f"            await {_problem_call('500', ANSWERS['unexpected']['title'], quoted(ANSWERS['unexpected']['detail']))};",
                "        }",
                "        // An address the API does not have, or a method it does not take",
                "        if (!context.Response.HasStarted && context.Response.StatusCode is 404 or 405 && context.Response.ContentLength is null)",
                "        {",
                "            if (context.Response.StatusCode == 404)",
                f"                await {_problem_call('404', ANSWERS['notFound']['title'], quoted(ANSWERS['notFound']['detail']))};",
                "            else",
                f"                await {_problem_call('405', ANSWERS['method']['title'], quoted(ANSWERS['method']['detail']))};",
                "        }",
                "    }",
                "}",
            ]
        ),
    }


def _guard_file(folder: str, ns: str) -> dict:
    return {
        "path": _in_folder(folder, "Http/HttpGuard.cs"),
        "content": file_text(
            [
                "using Microsoft.AspNetCore.Http.Features;",
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    "Guards every request: refuses a body larger than MaxBodyBytes with 413 and sets the security headers of an API (no sniffing, no framing, no caching, no referrer)."
                ),
                "public sealed class HttpGuard(RequestDelegate next)",
                "{",
                f"    public const long MaxBodyBytes = {MAX_BODY_BYTES};",
                "",
                "    public async Task InvokeAsync(HttpContext context)",
                "    {",
                "        var headers = context.Response.Headers;",
                '        headers["X-Content-Type-Options"] = "nosniff";',
                '        headers["X-Frame-Options"] = "DENY";',
                '        headers["Cache-Control"] = "no-store";',
                '        headers["Referrer-Policy"] = "no-referrer";',
                "        var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();",
                "        if (limit is { IsReadOnly: false })",
                "        {",
                "            limit.MaxRequestBodySize = MaxBodyBytes;",
                "        }",
                "        if (context.Request.ContentLength > MaxBodyBytes)",
                "        {",
                f"            await Problem.WriteAsync(context, 413, {quoted(ANSWERS['tooLarge']['title'])}, {quoted(ANSWERS['tooLarge']['detail'])});",
                "            return;",
                "        }",
                "        await next(context);",
                "    }",
                "}",
            ]
        ),
    }


def _rules_file(folder: str, ns: str) -> dict:
    return {
        "path": _in_folder(folder, "Http/DtoRules.cs"),
        "content": file_text(
            [
                "using System.ComponentModel.DataAnnotations;",
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    "Checks the rules a body's type declares with DataAnnotations ([StringLength], [Range], [EmailAddress]…) before the controller gets it: a body that breaks one is answered as 422."
                ),
                "public sealed class DtoRules : IEndpointFilter",
                "{",
                "    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)",
                "    {",
                "        foreach (var argument in context.Arguments)",
                "        {",
                "            if (argument is null || argument is string || argument.GetType().IsPrimitive || argument.GetType().IsValueType)",
                "            {",
                "                continue;",
                "            }",
                "            var broken = new List<ValidationResult>();",
                "            if (!Validator.TryValidateObject(argument, new ValidationContext(argument), broken, validateAllProperties: true))",
                "            {",
                '                var detail = string.Join("; ", broken.Select(result => result.ErrorMessage));',
                f'                return Results.Json(new {{ title = {quoted(ANSWERS["rule"]["title"])}, status = 422, detail }}, statusCode: 422, contentType: "application/problem+json");',
                "            }",
                "        }",
                "        return await next(context);",
                "    }",
                "}",
            ]
        ),
    }


def _security_file(plan: dict, folder: str, ns: str) -> dict | None:
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    challenge = f"Problem.WriteAsync(context, 401, {quoted(ANSWERS['unauthorized']['title'])}, {quoted(ANSWERS['unauthorized']['detail'])})"
    forbid = f"Problem.WriteAsync(context, 403, {quoted(ANSWERS['forbidden']['title'])}, {quoted(ANSWERS['forbidden']['detail'])})"
    api_key = [
        "using System.Security.Claims;",
        "using System.Security.Cryptography;",
        "using System.Text;",
        "using System.Text.Encodings.Web;",
        "using Microsoft.AspNetCore.Authentication;",
        "using Microsoft.Extensions.Options;",
        "",
        f"namespace {ns};",
        "",
        _xml_doc(
            "API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated. Without API_KEYS, no request is. Keys are compared in constant time."
        ),
        "public sealed class ApiKeyHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, IConfiguration configuration)",
        "    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)",
        "{",
        '    public const string SchemeName = "ApiKey";',
        "",
        "    private static byte[] Digest(string text) => SHA256.HashData(Encoding.UTF8.GetBytes(text));",
        "",
        "    protected override Task<AuthenticateResult> HandleAuthenticateAsync()",
        "    {",
        '        var key = Request.Headers["X-API-Key"].ToString();',
        '        var keys = (configuration["API_KEYS"] ?? "").Split(\',\', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);',
        "        if (key.Length == 0 || !keys.Any(valid => CryptographicOperations.FixedTimeEquals(Digest(key), Digest(valid))))",
        "        {",
        "            return Task.FromResult(AuthenticateResult.NoResult());",
        "        }",
        '        var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, "api-key")], SchemeName);',
        "        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));",
        "    }",
        "",
        "    protected override Task HandleChallengeAsync(AuthenticationProperties properties)",
        "    {",
        "        var context = Context;",
        f"        return {challenge};",
        "    }",
        "",
        "    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)",
        "    {",
        "        var context = Context;",
        f"        return {forbid};",
        "    }",
        "}",
        "",
        _xml_doc("The authentication of the API."),
        "public static class ApiSecurity",
        "{",
        "    public static IServiceCollection AddApiSecurity(this IServiceCollection services, IConfiguration configuration)",
        "    {",
        "        services.AddAuthentication(ApiKeyHandler.SchemeName).AddScheme<AuthenticationSchemeOptions, ApiKeyHandler>(ApiKeyHandler.SchemeName, null);",
        "        services.AddAuthorization();",
        "        return services;",
        "    }",
        "}",
    ]
    jwt = [
        "using System.Security.Cryptography;",
        "using System.Text;",
        "using Microsoft.AspNetCore.Authentication.JwtBearer;",
        "using Microsoft.IdentityModel.Tokens;",
        "",
        f"namespace {ns};",
        "",
        _xml_doc(
            'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles" claim. Without JWT_SECRET, every token is rejected.'
        ),
        "public static class ApiSecurity",
        "{",
        "    public static IServiceCollection AddApiSecurity(this IServiceCollection services, IConfiguration configuration)",
        "    {",
        '        var secret = configuration["JWT_SECRET"] ?? "";',
        '        var audience = configuration["JWT_AUDIENCE"] ?? "";',
        '        var issuer = configuration["JWT_ISSUER"] ?? "";',
        "        // Without a secret, a random key that nobody has: every token fails",
        "        var key = secret.Length > 0 ? Encoding.UTF8.GetBytes(secret) : RandomNumberGenerator.GetBytes(32);",
        "        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>",
        "        {",
        "            options.MapInboundClaims = false;",
        "            options.TokenValidationParameters = new TokenValidationParameters",
        "            {",
        "                IssuerSigningKey = new SymmetricSecurityKey(key),",
        "                ValidAlgorithms = [SecurityAlgorithms.HmacSha256],",
        "                RequireExpirationTime = true,",
        "                ValidateLifetime = true,",
        "                ClockSkew = TimeSpan.Zero,",
        "                ValidateAudience = audience.Length > 0,",
        "                ValidAudience = audience,",
        "                ValidateIssuer = issuer.Length > 0,",
        "                ValidIssuer = issuer,",
        '                RoleClaimType = "roles",',
        "            };",
        "            options.Events = new JwtBearerEvents",
        "            {",
        "                OnChallenge = challenge =>",
        "                {",
        "                    challenge.HandleResponse();",
        "                    var context = challenge.HttpContext;",
        f"                    return {challenge};",
        "                },",
        "                OnForbidden = forbidden =>",
        "                {",
        "                    var context = forbidden.HttpContext;",
        f"                    return {forbid};",
        "                },",
        "            };",
        "        });",
        "        services.AddAuthorization();",
        "        return services;",
        "    }",
        "}",
    ]
    return {
        "path": _in_folder(folder, "Http/ApiSecurity.cs"),
        "content": file_text(api_key if auth == "apiKey" else jwt),
    }


def _uses_patch(plan: dict) -> bool:
    """Whether a body of the plan has a field of DB2CRUD's `Patch` (decision 33)."""
    return any(re.match(r"^Patch\b", field["type"] or "") for type_ in plan["types"] for field in type_["fields"])


def _patch_file(plan: dict, folder: str, ns: str) -> dict:
    """Reads a field of an update into a DB2CRUD `Patch`, and lets one be left out."""
    return {
        "path": _in_folder(folder, "Http/PatchJson.cs"),
        "content": file_text(
            [
                "using System.Text.Json;",
                "using System.Text.Json.Serialization;",
                "using System.Text.Json.Serialization.Metadata;",
                _usings_for(plan, ["Patch"], ns),
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    "Reads a field of an update into a Patch: a field that comes, even as null, is Patch.Of(its value); one left out stays null, which the services take as absent."
                ),
                "public sealed class PatchJson : JsonConverterFactory",
                "{",
                "    public override bool CanConvert(Type typeToConvert) =>",
                "        typeToConvert.IsGenericType && typeToConvert.GetGenericTypeDefinition() == typeof(Patch<>);",
                "",
                "    public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>",
                "        (JsonConverter)Activator.CreateInstance(typeof(PatchConverter<>).MakeGenericType(typeToConvert.GetGenericArguments()[0]))!;",
                "",
                _xml_doc(
                    "A field of Patch may be left out, even when the constructor parameters are required.", "    "
                ),
                "    public static void LeaveOut(JsonTypeInfo info)",
                "    {",
                "        foreach (var property in info.Properties)",
                "        {",
                "            if (property.PropertyType.IsGenericType && property.PropertyType.GetGenericTypeDefinition() == typeof(Patch<>))",
                "            {",
                "                property.IsRequired = false;",
                "            }",
                "        }",
                "    }",
                "",
                "    private sealed class PatchConverter<T> : JsonConverter<Patch<T>>",
                "    {",
                "        public override bool HandleNull => true;",
                "",
                "        public override Patch<T> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>",
                "            Patch<T>.Of(JsonSerializer.Deserialize<T>(ref reader, options));",
                "",
                "        public override void Write(Utf8JsonWriter writer, Patch<T> value, JsonSerializerOptions options) =>",
                "            JsonSerializer.Serialize(writer, value.Value, options);",
                "    }",
                "}",
            ]
        ),
    }


def _layer_file(plan: dict, folder: str, ns: str) -> dict:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    auth = plan["settings"]["auth"] != "none"
    checked = plan["settings"]["validation"] != "none"
    patch = _uses_patch(plan)

    def registered(resource: dict) -> str:
        takes = ", ".join(dependency["type"] for dependency in resource["dependencies"]) or "nothing"
        return f"        services.AddScoped<{resource['controller']}>(); // TODO: register what {resource['controller']} takes ({takes})"

    return {
        "path": _in_folder(folder, "Http/HttpLayer.cs"),
        "content": file_text(
            [
                checked and "using System.Text.Json.Serialization;",
                patch and "using System.Text.Json.Serialization.Metadata;",
                _usings_for(plan, [resource["controller"] for resource in written], ns),
                "",
                f"namespace {ns};",
                "",
                _xml_doc(
                    "The HTTP layer of the controllers, written by Controller2API: AddHttpLayer registers it, UseHttpLayer adds it to the application."
                ),
                "public static class HttpLayer",
                "{",
                "    public static IServiceCollection AddHttpLayer(this IServiceCollection services, IConfiguration configuration)",
                "    {",
                checked
                and [
                    "        // A field the body's type does not have is an error, as openapi.json describes",
                    "        services.ConfigureHttpJsonOptions(options =>",
                    "        {",
                    "            options.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;",
                    "            options.SerializerOptions.RespectNullableAnnotations = true;",
                    "            options.SerializerOptions.RespectRequiredConstructorParameters = true;",
                    "        });",
                ],
                patch
                and [
                    "        // The fields of an update in Patch: read into it, and allowed to be left out",
                    "        services.ConfigureHttpJsonOptions(options =>",
                    "        {",
                    "            options.SerializerOptions.Converters.Add(new PatchJson());",
                    "            options.SerializerOptions.TypeInfoResolver = (options.SerializerOptions.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver())",
                    "                .WithAddedModifier(PatchJson.LeaveOut);",
                    "        });",
                ],
                "        // A value that cannot be read is thrown, so ApiErrors answers it as a problem detail",
                "        services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);",
                "        services.AddApiSecurity(configuration);" if auth else "        services.AddAuthorization();",
                plan["container"] != "aspnet" and [registered(resource) for resource in written],
                [
                    f"        services.AddScoped<{_operations_interface(resource)}, {_operations_class(resource)}>();"
                    for resource in written
                ],
                "        return services;",
                "    }",
                "",
                "    public static WebApplication UseHttpLayer(this WebApplication app)",
                "    {",
                "        app.UseMiddleware<ApiErrors>();",
                "        app.UseMiddleware<HttpGuard>();",
                auth and ["        app.UseAuthentication();", "        app.UseAuthorization();"],
                [f"        app.Map{_endpoints_class(resource)}();" for resource in written],
                "        return app;",
                "    }",
                "}",
            ]
        ),
    }


def _json_literal(value) -> str:
    """A C# literal of a JSON body: `\"\"\"{"a":1}\"\"\"`."""
    return f'"""{to_json(value)}"""'


_MALFORMED = '"{\\"unclosed\\": "'
_TOO_LARGE = '"\\"" + new string(\'a\', (int)HttpGuard.MaxBodyBytes) + "\\""'


def _fake_method(endpoint: dict) -> str:
    returns = endpoint["returns"] or "void"
    match = re.match(r"^(?:Value)?Task<(.+)>$", returns, re.DOTALL)
    inner = match.group(1) if match else None
    call = f"Call({', '.join(value['name'] for value in endpoint['arguments'])});"
    if returns == "void":
        body = call
    elif returns in ("Task", "ValueTask"):
        body = f"{call} return {returns}.CompletedTask;"
    elif inner:
        body = f"{call} return {'ValueTask' if returns.startswith('Value') else 'Task'}.FromResult<{inner}>(default!);"
    else:
        body = f"{call} return default!;"
    return f"    public {_signature(endpoint)} {{ {body} }}"


def _test_file(resource: dict, plan: dict, ns: str) -> dict:
    auth = plan["settings"]["auth"]
    validation = plan["settings"]["validation"]
    endpoints = written_endpoints(resource["endpoints"])
    operations = _operations_of(resource)
    fake_name = f"Fake{_operations_class(resource)}"
    tests: list = []

    def request(endpoint: dict, credentials: str | None, body: str | None, url: str | None = None) -> list:
        return [
            f"        using var request = new HttpRequestMessage(HttpMethod.{upper_first(endpoint['method'].lower())}, {quoted(url or sample_url(endpoint))});",
            bool(body) and f'        request.Content = new StringContent({body}, Encoding.UTF8, "application/json");',
            bool(credentials) and f"        {credentials}",
            "        using var response = await client.SendAsync(request);",
        ]

    for endpoint in endpoints:
        json = _json_literal(sample_body(endpoint, plan)) if endpoint["body"] else None
        credentials = None if endpoint["access"] == "public" else "Authorize(request);"
        name = upper_first(endpoint["name"])
        tests += [
            "",
            "    [Fact]",
            f"    public async Task {name}Answers{endpoint['status']}()",
            "    {",
            f"        var fake = new {fake_name}();",
            "        using var client = await ClientAsync(fake);",
            request(endpoint, credentials, json),
            f"        Assert.Equal({endpoint['status']}, (int)response.StatusCode);",
            "        Assert.Equal(1, fake.Calls);",
            "    }",
        ]
        page = page_check(endpoint)
        if page:
            # A long parameter is boxed as a long: the expected values are written as its literals
            expected = [
                f"{page['expected'][index]}{'L' if re.fullmatch(r'long\??', value['type'] or '') else ''}"
                for index, value in enumerate(endpoint["arguments"])
            ]
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}KeepsAPageWithinItsLimits()",
                "    {",
                f"        var fake = new {fake_name}();",
                "        using var client = await ClientAsync(fake);",
                request(endpoint, credentials, None, page["url"]),
                f"        Assert.Equal({endpoint['status']}, (int)response.StatusCode);",
                f"        Assert.Equal(new object?[] {{ {', '.join(expected)} }}, fake.Arguments);",
                "    }",
            ]
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            code = ERROR_ANSWERS[error["kind"]]["code"]
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}Answers{code}On{error['name']}()",
                "    {",
                f"        var fake = new {fake_name} {{ Throws = (Exception)RuntimeHelpers.GetUninitializedObject(typeof({error['name']})) }};",
                "        using var client = await ClientAsync(fake);",
                request(endpoint, credentials, json),
                f"        Assert.Equal({code}, (int)response.StatusCode);",
                '        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);',
                "    }",
            ]
        if endpoint["body"] and validation != "none":
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsAnUnknownField()",
                "    {",
                f"        var fake = new {fake_name}();",
                "        using var client = await ClientAsync(fake);",
                request(endpoint, credentials, _json_literal({**sample_body(endpoint, plan), "unknownField": True})),
                "        Assert.Equal(400, (int)response.StatusCode);",
                "        Assert.Equal(0, fake.Calls);",
                "    }",
            ]
        # The rules are the DTO's own attributes: only a body of a type of the input carries them
        broken = (
            broken_field(endpoint, plan)
            if validation == "rules" and endpoint["body"] and "type" in endpoint["body"]
            else None
        )
        if broken:
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsAValueThatBreaksARule()",
                "    {",
                f"        var fake = new {fake_name}();",
                "        using var client = await ClientAsync(fake);",
                request(
                    endpoint,
                    credentials,
                    _json_literal({**sample_body(endpoint, plan), broken["name"]: broken["value"]}),
                ),
                "        Assert.Equal(422, (int)response.StatusCode);",
                "        Assert.Equal(0, fake.Calls);",
                "    }",
            ]
        if endpoint["body"]:
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsMalformedJson()",
                "    {",
                f"        using var client = await ClientAsync(new {fake_name}());",
                request(endpoint, credentials, _MALFORMED),
                "        Assert.Equal(400, (int)response.StatusCode);",
                "    }",
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsATooLargeBody()",
                "    {",
                f"        using var client = await ClientAsync(new {fake_name}());",
                request(endpoint, credentials, _TOO_LARGE),
                "        Assert.Equal(413, (int)response.StatusCode);",
                "    }",
            ]
        if endpoint["access"] != "public":
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}NeedsCredentials()",
                "    {",
                f"        var fake = new {fake_name}();",
                "        using var client = await ClientAsync(fake);",
                request(endpoint, None, json),
                "        Assert.Equal(401, (int)response.StatusCode);",
                "        Assert.Equal(0, fake.Calls);",
                "    }",
            ]
        if endpoint["access"] != "public" and auth == "apiKey":
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsAWrongKey()",
                "    {",
                f"        using var client = await ClientAsync(new {fake_name}());",
                request(endpoint, 'request.Headers.Add("X-API-Key", "wrong-key");', json),
                "        Assert.Equal(401, (int)response.StatusCode);",
                "    }",
            ]
        if endpoint["access"] != "public" and auth == "jwt":
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsAnExpiredToken()",
                "    {",
                f"        using var client = await ClientAsync(new {fake_name}());",
                request(
                    endpoint,
                    'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles, -60));',
                    json,
                ),
                "        Assert.Equal(401, (int)response.StatusCode);",
                "    }",
                "",
                "    [Fact]",
                f"    public async Task {name}RejectsATokenSignedWithAnotherSecret()",
                "    {",
                f"        using var client = await ClientAsync(new {fake_name}());",
                request(
                    endpoint,
                    'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles, 60, "another-secret-with-at-least-32-bytes"));',
                    json,
                ),
                "        Assert.Equal(401, (int)response.StatusCode);",
                "    }",
            ]
        if endpoint["access"] == "roles" and auth == "jwt":
            tests += [
                "",
                "    [Fact]",
                f"    public async Task {name}NeedsItsRole()",
                "    {",
                f"        var fake = new {fake_name}();",
                "        using var client = await ClientAsync(fake);",
                request(
                    endpoint,
                    'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(["someone-else"]));',
                    json,
                ),
                "        Assert.Equal(403, (int)response.StatusCode);",
                "        Assert.Equal(0, fake.Calls);",
                "    }",
            ]
    if endpoints:
        first = endpoints[0]
        tests += [
            "",
            "    [Fact]",
            "    public async Task AnUnexpectedErrorHidesItsDetails()",
            "    {",
            f'        using var client = await ClientAsync(new {fake_name} {{ Throws = new InvalidOperationException("internal detail") }});',
            request(
                first,
                None if first["access"] == "public" else "Authorize(request);",
                _json_literal(sample_body(first, plan)) if first["body"] else None,
            ),
            "        Assert.Equal(500, (int)response.StatusCode);",
            '        Assert.DoesNotContain("internal detail", await response.Content.ReadAsStringAsync());',
            '        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());',
            "    }",
        ]
    roles = list(dict.fromkeys(role for endpoint in endpoints for role in endpoint["roles"]))
    code = "\n".join(lines(*tests))
    return {
        "path": f"tests/Http.Tests/{_endpoints_class(resource)}Tests.cs",
        "content": file_text(
            [
                "AuthenticationHeaderValue" in code and "using System.Net.Http.Headers;",
                "RuntimeHelpers" in code and "using System.Runtime.CompilerServices;",
                "using System.Text;",
                "using Microsoft.AspNetCore.Builder;",
                "using Microsoft.AspNetCore.Hosting;",
                "using Microsoft.AspNetCore.TestHost;",
                "using Microsoft.Extensions.DependencyInjection;",
                "using Microsoft.Extensions.Logging;",
                auth == "jwt"
                and ["using Microsoft.IdentityModel.JsonWebTokens;", "using Microsoft.IdentityModel.Tokens;"],
                f"using {ns};",
                _usings_for(
                    plan,
                    [
                        *[
                            text
                            for endpoint in operations
                            for text in [endpoint["returns"], *map(_cs_type, endpoint["arguments"])]
                        ],
                        *[error["name"] for error in plan["errors"]],
                    ],
                    ns,
                ),
                "",
                "namespace Http.Tests;",
                "",
                _xml_doc(
                    f"A fake {_operations_interface(resource)}: it counts its calls and throws what a test gives it."
                ),
                f"public sealed class {fake_name} : {_operations_interface(resource)}",
                "{",
                "    public Exception? Throws { get; init; }",
                "    public int Calls { get; private set; }",
                "",
                "    public object?[] Arguments { get; private set; } = [];",
                "",
                "    private void Call(params object?[] arguments)",
                "    {",
                "        Calls++;",
                "        Arguments = arguments;",
                "        if (Throws is not null) throw Throws;",
                "    }",
                "",
                [_fake_method(endpoint) for endpoint in operations],
                "}",
                "",
                _xml_doc(
                    f"Tests of the endpoints of {resource['resource']} over a fake {resource['controller']}: each status, each domain error, the body checks and who may call them. Written by Controller2API."
                ),
                f"public class {_endpoints_class(resource)}Tests",
                "{",
                auth == "apiKey" and f"    private const string ApiKey = {quoted(TEST_API_KEY)};",
                auth == "jwt"
                and [
                    f"    private const string Secret = {quoted(TEST_JWT_SECRET)};",
                    f"    private static readonly string[] Roles = [{', '.join(quoted(role) for role in roles)}];",
                ],
                "",
                f"    private static async Task<HttpClient> ClientAsync({fake_name} fake)",
                "    {",
                '        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Test" });',
                "        builder.WebHost.UseTestServer();",
                "        builder.Logging.ClearProviders();",
                auth == "apiKey" and '        builder.Configuration["API_KEYS"] = ApiKey;',
                auth == "jwt" and '        builder.Configuration["JWT_SECRET"] = Secret;',
                "        builder.Services.AddHttpLayer(builder.Configuration);",
                f"        builder.Services.AddSingleton<{_operations_interface(resource)}>(fake);",
                "        var app = builder.Build();",
                "        app.UseHttpLayer();",
                "        await app.StartAsync();",
                "        return app.GetTestClient();",
                "    }",
                auth == "apiKey"
                and [
                    "",
                    '    private static void Authorize(HttpRequestMessage request) => request.Headers.Add("X-API-Key", ApiKey);',
                ],
                auth == "jwt"
                and [
                    "",
                    "    /// <summary>A token signed with the tests' secret, with these roles.</summary>",
                    "    private static string Token(string[] roles, int expiresIn = 60, string secret = Secret)",
                    "    {",
                    "        var now = DateTime.UtcNow;",
                    "        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor",
                    "        {",
                    '            Subject = new System.Security.Claims.ClaimsIdentity([new System.Security.Claims.Claim("sub", "test")]),',
                    '            Claims = new Dictionary<string, object> { ["roles"] = roles },',
                    "            NotBefore = now.AddSeconds(Math.Min(0, expiresIn) - 60),",
                    "            IssuedAt = now.AddSeconds(Math.Min(0, expiresIn) - 60),",
                    "            Expires = now.AddSeconds(expiresIn),",
                    "            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)), SecurityAlgorithms.HmacSha256),",
                    "        });",
                    "    }",
                    "",
                    '    private static void Authorize(HttpRequestMessage request) => request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles));',
                ],
                tests,
                "}",
            ]
        ),
    }


def _test_project(plan: dict) -> dict:
    folder = _project_folder(plan)
    reference = f"../../{_in_folder(folder, f'{_project_name(plan)}.csproj')}"
    return {
        "path": "tests/Http.Tests/Http.Tests.csproj",
        "content": file_text(
            [
                "<!-- Tests of the HTTP layer written by Controller2API. -->",
                '<Project Sdk="Microsoft.NET.Sdk">',
                "",
                "  <PropertyGroup>",
                f"    <TargetFramework>{DOTNET_VERSION}</TargetFramework>",
                "    <Nullable>enable</Nullable>",
                "    <ImplicitUsings>enable</ImplicitUsings>",
                "    <IsPackable>false</IsPackable>",
                "    <!-- xunit v3 runs as a program, on Microsoft.Testing.Platform (global.json) -->",
                "    <OutputType>Exe</OutputType>",
                "  </PropertyGroup>",
                "",
                "  <ItemGroup>",
                '    <FrameworkReference Include="Microsoft.AspNetCore.App" />',
                f'    <PackageReference Include="Microsoft.AspNetCore.TestHost" Version="{_ASPNET_PACKAGES}" />',
                '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.*" />',
                '    <PackageReference Include="xunit.v3" Version="4.0.*" />',
                '    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.*" />',
                "  </ItemGroup>",
                "",
                "  <ItemGroup>",
                '    <Using Include="Xunit" />',
                "  </ItemGroup>",
                "",
                "  <ItemGroup>",
                "    <!-- TODO: if your project file is elsewhere or has another name, change this path -->",
                f'    <ProjectReference Include="{reference}" />',
                "  </ItemGroup>",
                "",
                "</Project>",
            ]
        ),
    }


def _application_files(plan: dict, folder: str, ns: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    return [
        {
            "path": _in_folder(folder, f"{_project_name(plan)}.csproj"),
            "content": file_text(
                [
                    "<!-- The minimal ASP.NET Core application around the HTTP layer, written by Controller2API. -->",
                    '<Project Sdk="Microsoft.NET.Sdk.Web">',
                    "",
                    "  <PropertyGroup>",
                    f"    <TargetFramework>{DOTNET_VERSION}</TargetFramework>",
                    "    <Nullable>enable</Nullable>",
                    "    <ImplicitUsings>enable</ImplicitUsings>",
                    "  </PropertyGroup>",
                    auth == "jwt"
                    and [
                        "",
                        "  <ItemGroup>",
                        f'    <PackageReference Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="{_ASPNET_PACKAGES}" />',
                        "  </ItemGroup>",
                    ],
                    "",
                    "</Project>",
                ]
            ),
        },
        {
            "path": _in_folder(folder, "Program.cs"),
            "content": file_text(
                [
                    f"using {ns};",
                    "",
                    "// Starts the API: dotnet run. Written by Controller2API: the minimal ASP.NET Core application around the HTTP layer.",
                    "var builder = WebApplication.CreateBuilder(args);",
                    "builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = HttpGuard.MaxBodyBytes);",
                    "builder.Services.AddHttpLayer(builder.Configuration);",
                    "// TODO: register what the controllers take (their services and repositories)",
                    "",
                    "var app = builder.Build();",
                    "app.UseHttpLayer();",
                    "app.Run();",
                    "",
                    "/// <summary>The entry point, visible to the tests.</summary>",
                    "public partial class Program;",
                ]
            ),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
                    "",
                    "# Address the API listens on",
                    "ASPNETCORE_URLS=http://0.0.0.0:8080",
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
        {"path": ".gitignore", "content": file_text(["bin/", "obj/", ".env", ".vs/", ".idea/"])},
    ]


def aspnet_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    layer = _namespaces(plan)["layer"]
    auth = plan["settings"]["auth"]
    jwt_package = ", and the package `Microsoft.AspNetCore.Authentication.JwtBearer`" if auth == "jwt" else ""
    return lines(
        f"Your project uses the Web SDK (`Microsoft.NET.Sdk.Web`) or references `Microsoft.AspNetCore.App`{jwt_package}.",
        f"In `Program.cs`: `builder.Services.AddHttpLayer(builder.Configuration)` and `app.UseHttpLayer()` (namespace `{layer}`).",
        plan["container"] != "aspnet"
        and "Register what each controller takes (its services and repositories) in the container.",
        'The tests run on Microsoft.Testing.Platform: if your solution already has a `global.json`, add `"test": { "runner": "Microsoft.Testing.Platform" }` to it instead of taking this one.',
        f"The tests reference `{_in_folder(_project_folder(plan), f'{_project_name(plan)}.csproj')}`; change the path in `tests/Http.Tests/Http.Tests.csproj` if yours is elsewhere.",
        auth == "apiKey" and "The accepted keys in the configuration value or environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_aspnet(plan: dict) -> list[dict]:
    """Writes the ASP.NET Core HTTP layer of a plan."""
    layer = _namespaces(plan)["layer"]
    folder = _project_folder(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    security = _security_file(plan, folder, layer)
    files = [
        _layer_file(plan, folder, layer),
        *[
            file
            for resource in written
            for file in (
                _operations_file(resource, plan, folder, layer),
                _endpoints_file(resource, plan, folder, layer),
            )
        ],
        _errors_file(plan, folder, layer),
        _guard_file(folder, layer),
        *([_patch_file(plan, folder, layer)] if _uses_patch(plan) else []),
        *([_rules_file(folder, layer)] if plan["settings"]["validation"] == "rules" else []),
        *([security] if security else []),
        _test_project(plan),
        # xunit v3 runs on Microsoft.Testing.Platform, which `dotnet test` uses when global.json says so
        {"path": "global.json", "content": f"{to_json({'test': {'runner': 'Microsoft.Testing.Platform'}}, 2)}\n"},
        *[_test_file(resource, plan, layer) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, folder, layer)
    return files
