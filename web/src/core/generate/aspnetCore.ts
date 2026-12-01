/**
 * The HTTP layer in ASP.NET Core 10 (minimal APIs): per controller, an interface of the operations the endpoints
 * call with an adapter that calls the controller (decision 14), so the tests can stand a fake in for it; the
 * endpoints, with who may call each one; the domain errors as problem details; a guard with the body limit and
 * the security headers; the authentication (an API key, or a JWT with JwtBearer) and xUnit tests over TestServer
 * (decision 26). Without an application, a minimal one is written too (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanResource, PlanValue } from './plan.ts'
import {
  ANSWERS,
  brokenField,
  ERROR_ANSWERS,
  MAX_BODY_BYTES,
  pageCheck,
  sampleBody,
  sampleUrl,
  TEST_API_KEY,
  TEST_JWT_SECRET,
  upperFirst,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, quoted, type Line } from './text.ts'

export const DOTNET_VERSION = 'net10.0'
const ASPNET_PACKAGES = '10.0.*'

const xmlDoc = (text: string, indent = '') =>
  `${indent}/// <summary>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</summary>`

/** The namespace of the controllers, and the one of the layer beside it (`Shop.Controllers` → `Shop.Http`). */
function namespaces(plan: HttpPlan): { controllers: string; layer: string } {
  const controllers = plan.resources[0]?.module || plan.modules[plan.resources[0]?.controller ?? ''] || 'App'
  const parts = controllers.split('.')
  const layer = parts.length > 1 ? [...parts.slice(0, -1), 'Http'].join('.') : `${controllers}.Http`
  return { controllers, layer }
}

/** The folder of the controllers' project (`src/Shop/Controllers/OrderController.cs` → `src/Shop`), or the root. */
function projectFolder(plan: HttpPlan): string {
  const file = plan.locations[plan.resources[0]?.controller ?? '']?.file
  if (!file) return ''
  const parts = file.split('/').slice(0, -1)
  return parts.slice(0, -1).join('/')
}

const inFolder = (folder: string, path: string) => (folder === '' ? path : `${folder}/${path}`)

/** The name of the project file: the folder's (`src/Shop` → `Shop.csproj`), else the first part of the namespace. */
function projectName(plan: HttpPlan): string {
  const folder = projectFolder(plan)
  return folder === '' ? namespaces(plan).controllers.split('.')[0] : folder.split('/').pop()!
}

/** The `using` lines a file needs for names of the input outside its namespace. */
function usingsFor(plan: HttpPlan, names: Iterable<string>, own: string): string[] {
  const found = new Set<string>()
  for (const text of names)
    for (const name of text.match(/[A-Za-z_]\w*/g) ?? []) {
      const module = plan.modules[name]
      if (module && module !== own) found.add(module)
    }
  return [...found].sort().map((module) => `using ${module};`)
}

const operationsInterface = (resource: PlanResource) => `I${upperFirst(resource.resource)}Operations`
const operationsClass = (resource: PlanResource) => `${upperFirst(resource.resource)}Operations`
const endpointsClass = (resource: PlanResource) => `${upperFirst(resource.resource)}Endpoints`
const bodyRecord = (endpoint: PlanEndpoint) => `${upperFirst(endpoint.name)}Body`
const csType = (value: PlanValue) => value.type ?? 'string'

/** Whether a C# return type is a task (`Task`, `Task<T>`, `ValueTask<T>`). */
const isTask = (returns: string) => /^(Value)?Task\b/.test(returns)

/** The distinct operations of a resource's written endpoints, in order. */
function operationsOf(resource: PlanResource): PlanEndpoint[] {
  const seen = new Set<string>()
  return writtenEndpoints(resource.endpoints).filter((endpoint) => !seen.has(endpoint.operation) && seen.add(endpoint.operation))
}

function signature(endpoint: PlanEndpoint): string {
  const parameters = endpoint.arguments.map(
    (value) => `${csType(value)} ${value.name}${value.default !== undefined ? ` = ${value.default}` : ''}`,
  )
  return `${endpoint.returns || 'void'} ${endpoint.operation}(${parameters.join(', ')})`
}

function operationsFile(resource: PlanResource, plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  const operations = operationsOf(resource)
  const field = '_controller'
  return {
    path: inFolder(folder, `Http/${operationsClass(resource)}.cs`),
    content: fileText([
      usingsFor(
        plan,
        [resource.controller, ...operations.flatMap((endpoint) => [endpoint.returns, ...endpoint.arguments.map(csType)])],
        ns,
      ),
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        `What the endpoints of ${resource.resource} call: the operations of ${resource.controller}, so the tests can stand a fake in for it.`,
      ),
      `public interface ${operationsInterface(resource)}`,
      '{',
      operations.map((endpoint) => [xmlDoc(`${endpoint.summary}.`, '    '), `    ${signature(endpoint)};`]),
      '}',
      '',
      xmlDoc(`The operations of ${resource.resource}, each one calling ${resource.controller} as it is.`),
      `public sealed class ${operationsClass(resource)}(${resource.controller} controller) : ${operationsInterface(resource)}`,
      '{',
      `    private readonly ${resource.controller} ${field} = controller;`,
      operations.map((endpoint) => [
        '',
        `    public ${signature(endpoint)} => ${field}.${endpoint.operation}(${endpoint.arguments.map((value) => value.name).join(', ')});`,
      ]),
      '}',
    ]),
  }
}

function authorization(endpoint: PlanEndpoint, plan: HttpPlan): string {
  if (plan.settings.auth === 'none' || endpoint.access === 'public') return '.AllowAnonymous()'
  if (endpoint.access === 'roles') return `.RequireAuthorization(policy => policy.RequireRole(${endpoint.roles.map(quoted).join(', ')}))`
  return '.RequireAuthorization()'
}

function mapping(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const parameters: string[] = []
  const call: string[] = []
  for (const value of endpoint.arguments) {
    if (value.in === 'path') {
      parameters.push(`${csType(value)} ${value.name}`)
      call.push(value.name)
    } else if (value.in === 'query' && value.page) {
      // A paging value left out is the method's default or a usual one, and a page never goes past its limits
      const page = value.page
      parameters.push(`[FromQuery(Name = ${quoted(value.name)})] ${csType(value).replace(/\?$/, '')}? ${value.name}`)
      const read = `${value.name} ?? ${page.fallback}`
      call.push(page.maximum === null ? `Math.Max(${read}, ${page.minimum})` : `Math.Clamp(${read}, ${page.minimum}, ${page.maximum})`)
    } else if (value.in === 'query') {
      parameters.push(
        `[FromQuery(Name = ${quoted(value.name)})] ${csType(value)}${value.optional && !csType(value).endsWith('?') ? '?' : ''} ${value.name}`,
      )
      call.push(value.optional && !csType(value).endsWith('?') ? `${value.name}!` : value.name)
    } else if (endpoint.body && 'type' in endpoint.body) {
      parameters.push(`[FromBody] ${csType(value)} ${value.name}`)
      call.push(value.name)
    } else call.push(`body.${upperFirst(value.name)}`)
  }
  if (endpoint.body && 'fields' in endpoint.body) parameters.push(`[FromBody] ${bodyRecord(endpoint)} body`)
  parameters.push(`${operationsInterface(resource)} operations`)
  const task = isTask(endpoint.returns)
  const invoke = `${task ? 'await ' : ''}operations.${endpoint.operation}(${call.join(', ')})`
  const answer = endpoint.response
    ? endpoint.status === 200
      ? `Results.Ok(${invoke})`
      : `Results.Json(${invoke}, statusCode: ${endpoint.status})`
    : null
  const verb = upperFirst(endpoint.method.toLowerCase())
  const lambda = `${task ? 'async ' : ''}(${parameters.join(', ')})`
  return [
    '',
    `        // ${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}.`,
    endpoint.ownership &&
      '        // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    answer
      ? `        app.Map${verb}(${quoted(endpoint.fullPath)}, ${lambda} => ${answer})`
      : [
          `        app.Map${verb}(${quoted(endpoint.fullPath)}, ${lambda} =>`,
          '        {',
          `            ${invoke};`,
          endpoint.status === 204
            ? '            return Results.NoContent();'
            : `            return Results.StatusCode(${endpoint.status});`,
          '        })',
        ],
    `            .WithName(${quoted(endpoint.name)})`,
    plan.settings.validation === 'rules' && endpoint.body !== null && '            .AddEndpointFilter<DtoRules>()',
    `            ${authorization(endpoint, plan)};`,
  ]
}

function endpointsFile(resource: PlanResource, plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  const endpoints = writtenEndpoints(resource.endpoints)
  const maps = endpoints.flatMap((endpoint) => mapping(endpoint, resource, plan))
  const records = endpoints
    .filter((endpoint) => endpoint.body && 'fields' in endpoint.body)
    .map((endpoint) => [
      '',
      xmlDoc(`The body of ${endpoint.name}: the values it passes to ${resource.controller}.${endpoint.operation}.`),
      `public sealed record ${bodyRecord(endpoint)}(${(endpoint.body as { fields: PlanValue[] }).fields.map((value) => `${csType(value)} ${upperFirst(value.name)}`).join(', ')});`,
    ])
  const code = lines(...maps).join('\n')
  return {
    path: inFolder(folder, `Http/${endpointsClass(resource)}.cs`),
    content: fileText([
      code.includes('[From') && 'using Microsoft.AspNetCore.Mvc;',
      usingsFor(
        plan,
        endpoints.flatMap((endpoint) => endpoint.arguments.map(csType)),
        ns,
      ),
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        `The HTTP endpoints of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers. Written by Controller2API.`,
      ),
      `public static class ${endpointsClass(resource)}`,
      '{',
      `    public static IEndpointRouteBuilder Map${endpointsClass(resource)}(this IEndpointRouteBuilder app)`,
      '    {',
      maps,
      '        return app;',
      '    }',
      '}',
      records,
    ]),
  }
}

/** A problem detail written by the layer, as JSON. */
const problemCall = (status: string, title: string, detail: string) => `Problem.WriteAsync(context, ${status}, ${quoted(title)}, ${detail})`

function errorsFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  return {
    path: inFolder(folder, 'Http/ApiErrors.cs'),
    content: fileText([
      'using System.Text.Json;',
      'using Microsoft.AspNetCore.Http;',
      usingsFor(
        plan,
        plan.errors.map((error) => error.name),
        ns,
      ),
      '',
      `namespace ${ns};`,
      '',
      xmlDoc('Writes a problem detail (RFC 9457).'),
      'public static class Problem',
      '{',
      '    public static Task WriteAsync(HttpContext context, int status, string title, string detail)',
      '    {',
      '        context.Response.StatusCode = status;',
      '        context.Response.ContentType = "application/problem+json";',
      '        return context.Response.WriteAsync(JsonSerializer.Serialize(new { title, status, detail }));',
      '    }',
      '}',
      '',
      xmlDoc(
        'Answers every error of the endpoints as a problem detail, with the status openapi.json describes: the domain errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal details.',
      ),
      'public sealed class ApiErrors(RequestDelegate next, ILogger<ApiErrors> logger)',
      '{',
      '    public async Task InvokeAsync(HttpContext context)',
      '    {',
      '        try',
      '        {',
      '            await next(context);',
      '        }',
      plan.errors.map((error) => [
        `        catch (${error.name} error)`,
        '        {',
        `            await ${problemCall(String(ERROR_ANSWERS[error.kind].code), ERROR_ANSWERS[error.kind].title, 'error.Message')};`,
        '        }',
      ]),
      plan.unplacedErrors.map(
        (error) =>
          `        // TODO: the controllers throw ${error.name}, but the input does not say its namespace. Add its using and catch it with ${ERROR_ANSWERS[error.kind].code}.`,
      ),
      '        catch (BadHttpRequestException error)',
      '        {',
      '            // A body over the limit, a value of the path or the query that does not fit its type, JSON that cannot be read',
      '            if (error.StatusCode == StatusCodes.Status413PayloadTooLarge)',
      `                await ${problemCall('413', ANSWERS.tooLarge.title, quoted(ANSWERS.tooLarge.detail))};`,
      '            else',
      `                await ${problemCall('400', ANSWERS.badRequest.title, quoted(ANSWERS.badRequest.detail))};`,
      '        }',
      '        catch (JsonException)',
      '        {',
      `            await ${problemCall('400', ANSWERS.badRequest.title, quoted(ANSWERS.badRequest.detail))};`,
      '        }',
      '        catch (Exception error) when (!context.Response.HasStarted)',
      '        {',
      '            logger.LogError(error, "Unexpected error");',
      `            await ${problemCall('500', ANSWERS.unexpected.title, quoted(ANSWERS.unexpected.detail))};`,
      '        }',
      '        // An address the API does not have, or a method it does not take',
      '        if (!context.Response.HasStarted && context.Response.StatusCode is 404 or 405 && context.Response.ContentLength is null)',
      '        {',
      '            if (context.Response.StatusCode == 404)',
      `                await ${problemCall('404', ANSWERS.notFound.title, quoted(ANSWERS.notFound.detail))};`,
      '            else',
      `                await ${problemCall('405', ANSWERS.method.title, quoted(ANSWERS.method.detail))};`,
      '        }',
      '    }',
      '}',
    ]),
  }
}

function guardFile(folder: string, ns: string): GeneratedFile {
  return {
    path: inFolder(folder, 'Http/HttpGuard.cs'),
    content: fileText([
      'using Microsoft.AspNetCore.Http.Features;',
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        'Guards every request: refuses a body larger than MaxBodyBytes with 413 and sets the security headers of an API (no sniffing, no framing, no caching, no referrer).',
      ),
      'public sealed class HttpGuard(RequestDelegate next)',
      '{',
      `    public const long MaxBodyBytes = ${MAX_BODY_BYTES};`,
      '',
      '    public async Task InvokeAsync(HttpContext context)',
      '    {',
      '        var headers = context.Response.Headers;',
      '        headers["X-Content-Type-Options"] = "nosniff";',
      '        headers["X-Frame-Options"] = "DENY";',
      '        headers["Cache-Control"] = "no-store";',
      '        headers["Referrer-Policy"] = "no-referrer";',
      '        var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();',
      '        if (limit is { IsReadOnly: false })',
      '        {',
      '            limit.MaxRequestBodySize = MaxBodyBytes;',
      '        }',
      '        if (context.Request.ContentLength > MaxBodyBytes)',
      '        {',
      `            await Problem.WriteAsync(context, 413, ${quoted(ANSWERS.tooLarge.title)}, ${quoted(ANSWERS.tooLarge.detail)});`,
      '            return;',
      '        }',
      '        await next(context);',
      '    }',
      '}',
    ]),
  }
}

function rulesFile(folder: string, ns: string): GeneratedFile {
  return {
    path: inFolder(folder, 'Http/DtoRules.cs'),
    content: fileText([
      'using System.ComponentModel.DataAnnotations;',
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        "Checks the rules a body's type declares with DataAnnotations ([StringLength], [Range], [EmailAddress]…) before the controller gets it: a body that breaks one is answered as 422.",
      ),
      'public sealed class DtoRules : IEndpointFilter',
      '{',
      '    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)',
      '    {',
      '        foreach (var argument in context.Arguments)',
      '        {',
      '            if (argument is null || argument is string || argument.GetType().IsPrimitive || argument.GetType().IsValueType)',
      '            {',
      '                continue;',
      '            }',
      '            var broken = new List<ValidationResult>();',
      '            if (!Validator.TryValidateObject(argument, new ValidationContext(argument), broken, validateAllProperties: true))',
      '            {',
      `                var detail = string.Join("; ", broken.Select(result => result.ErrorMessage));`,
      `                return Results.Json(new { title = ${quoted(ANSWERS.rule.title)}, status = 422, detail }, statusCode: 422, contentType: "application/problem+json");`,
      '            }',
      '        }',
      '        return await next(context);',
      '    }',
      '}',
    ]),
  }
}

function securityFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  const challenge = `Problem.WriteAsync(context, 401, ${quoted(ANSWERS.unauthorized.title)}, ${quoted(ANSWERS.unauthorized.detail)})`
  const forbid = `Problem.WriteAsync(context, 403, ${quoted(ANSWERS.forbidden.title)}, ${quoted(ANSWERS.forbidden.detail)})`
  return {
    path: inFolder(folder, 'Http/ApiSecurity.cs'),
    content: fileText(
      auth === 'apiKey'
        ? [
            'using System.Security.Claims;',
            'using System.Security.Cryptography;',
            'using System.Text;',
            'using System.Text.Encodings.Web;',
            'using Microsoft.AspNetCore.Authentication;',
            'using Microsoft.Extensions.Options;',
            '',
            `namespace ${ns};`,
            '',
            xmlDoc(
              'API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated. Without API_KEYS, no request is. Keys are compared in constant time.',
            ),
            'public sealed class ApiKeyHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, IConfiguration configuration)',
            '    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)',
            '{',
            '    public const string SchemeName = "ApiKey";',
            '',
            '    private static byte[] Digest(string text) => SHA256.HashData(Encoding.UTF8.GetBytes(text));',
            '',
            '    protected override Task<AuthenticateResult> HandleAuthenticateAsync()',
            '    {',
            '        var key = Request.Headers["X-API-Key"].ToString();',
            '        var keys = (configuration["API_KEYS"] ?? "").Split(\',\', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);',
            '        if (key.Length == 0 || !keys.Any(valid => CryptographicOperations.FixedTimeEquals(Digest(key), Digest(valid))))',
            '        {',
            '            return Task.FromResult(AuthenticateResult.NoResult());',
            '        }',
            '        var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, "api-key")], SchemeName);',
            '        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));',
            '    }',
            '',
            '    protected override Task HandleChallengeAsync(AuthenticationProperties properties)',
            '    {',
            '        var context = Context;',
            `        return ${challenge};`,
            '    }',
            '',
            '    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)',
            '    {',
            '        var context = Context;',
            `        return ${forbid};`,
            '    }',
            '}',
            '',
            xmlDoc('The authentication of the API.'),
            'public static class ApiSecurity',
            '{',
            '    public static IServiceCollection AddApiSecurity(this IServiceCollection services, IConfiguration configuration)',
            '    {',
            '        services.AddAuthentication(ApiKeyHandler.SchemeName).AddScheme<AuthenticationSchemeOptions, ApiKeyHandler>(ApiKeyHandler.SchemeName, null);',
            '        services.AddAuthorization();',
            '        return services;',
            '    }',
            '}',
          ]
        : [
            'using System.Security.Cryptography;',
            'using System.Text;',
            'using Microsoft.AspNetCore.Authentication.JwtBearer;',
            'using Microsoft.IdentityModel.Tokens;',
            '',
            `namespace ${ns};`,
            '',
            xmlDoc(
              'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles" claim. Without JWT_SECRET, every token is rejected.',
            ),
            'public static class ApiSecurity',
            '{',
            '    public static IServiceCollection AddApiSecurity(this IServiceCollection services, IConfiguration configuration)',
            '    {',
            '        var secret = configuration["JWT_SECRET"] ?? "";',
            '        var audience = configuration["JWT_AUDIENCE"] ?? "";',
            '        var issuer = configuration["JWT_ISSUER"] ?? "";',
            '        // Without a secret, a random key that nobody has: every token fails',
            '        var key = secret.Length > 0 ? Encoding.UTF8.GetBytes(secret) : RandomNumberGenerator.GetBytes(32);',
            '        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>',
            '        {',
            '            options.MapInboundClaims = false;',
            '            options.TokenValidationParameters = new TokenValidationParameters',
            '            {',
            '                IssuerSigningKey = new SymmetricSecurityKey(key),',
            '                ValidAlgorithms = [SecurityAlgorithms.HmacSha256],',
            '                RequireExpirationTime = true,',
            '                ValidateLifetime = true,',
            '                ClockSkew = TimeSpan.Zero,',
            '                ValidateAudience = audience.Length > 0,',
            '                ValidAudience = audience,',
            '                ValidateIssuer = issuer.Length > 0,',
            '                ValidIssuer = issuer,',
            '                RoleClaimType = "roles",',
            '            };',
            '            options.Events = new JwtBearerEvents',
            '            {',
            '                OnChallenge = challenge =>',
            '                {',
            '                    challenge.HandleResponse();',
            '                    var context = challenge.HttpContext;',
            `                    return ${challenge};`,
            '                },',
            '                OnForbidden = forbidden =>',
            '                {',
            '                    var context = forbidden.HttpContext;',
            `                    return ${forbid};`,
            '                },',
            '            };',
            '        });',
            '        services.AddAuthorization();',
            '        return services;',
            '    }',
            '}',
          ],
    ),
  }
}

/** Whether a body of the plan has a field of DB2CRUD's `Patch` (decision 33). */
const usesPatch = (plan: HttpPlan) => plan.types.some((type) => type.fields.some((field) => /^Patch\b/.test(field.type ?? '')))

/** Reads a field of an update into a DB2CRUD `Patch`, and lets one be left out. */
function patchFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  return {
    path: inFolder(folder, 'Http/PatchJson.cs'),
    content: fileText([
      'using System.Text.Json;',
      'using System.Text.Json.Serialization;',
      'using System.Text.Json.Serialization.Metadata;',
      usingsFor(plan, ['Patch'], ns),
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        'Reads a field of an update into a Patch: a field that comes, even as null, is Patch.Of(its value); one left out stays null, which the services take as absent.',
      ),
      'public sealed class PatchJson : JsonConverterFactory',
      '{',
      '    public override bool CanConvert(Type typeToConvert) =>',
      '        typeToConvert.IsGenericType && typeToConvert.GetGenericTypeDefinition() == typeof(Patch<>);',
      '',
      '    public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>',
      '        (JsonConverter)Activator.CreateInstance(typeof(PatchConverter<>).MakeGenericType(typeToConvert.GetGenericArguments()[0]))!;',
      '',
      xmlDoc('A field of Patch may be left out, even when the constructor parameters are required.', '    '),
      '    public static void LeaveOut(JsonTypeInfo info)',
      '    {',
      '        foreach (var property in info.Properties)',
      '        {',
      '            if (property.PropertyType.IsGenericType && property.PropertyType.GetGenericTypeDefinition() == typeof(Patch<>))',
      '            {',
      '                property.IsRequired = false;',
      '            }',
      '        }',
      '    }',
      '',
      '    private sealed class PatchConverter<T> : JsonConverter<Patch<T>>',
      '    {',
      '        public override bool HandleNull => true;',
      '',
      '        public override Patch<T> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>',
      '            Patch<T>.Of(JsonSerializer.Deserialize<T>(ref reader, options));',
      '',
      '        public override void Write(Utf8JsonWriter writer, Patch<T> value, JsonSerializerOptions options) =>',
      '            JsonSerializer.Serialize(writer, value.Value, options);',
      '    }',
      '}',
    ]),
  }
}

function layerFile(plan: HttpPlan, folder: string, ns: string): GeneratedFile {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const auth = plan.settings.auth !== 'none'
  const checked = plan.settings.validation !== 'none'
  const patch = usesPatch(plan)
  return {
    path: inFolder(folder, 'Http/HttpLayer.cs'),
    content: fileText([
      checked && 'using System.Text.Json.Serialization;',
      patch && 'using System.Text.Json.Serialization.Metadata;',
      usingsFor(
        plan,
        written.map((resource) => resource.controller),
        ns,
      ),
      '',
      `namespace ${ns};`,
      '',
      xmlDoc(
        'The HTTP layer of the controllers, written by Controller2API: AddHttpLayer registers it, UseHttpLayer adds it to the application.',
      ),
      'public static class HttpLayer',
      '{',
      '    public static IServiceCollection AddHttpLayer(this IServiceCollection services, IConfiguration configuration)',
      '    {',
      checked && [
        "        // A field the body's type does not have is an error, as openapi.json describes",
        '        services.ConfigureHttpJsonOptions(options =>',
        '        {',
        '            options.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;',
        '            options.SerializerOptions.RespectNullableAnnotations = true;',
        '            options.SerializerOptions.RespectRequiredConstructorParameters = true;',
        '        });',
      ],
      patch && [
        '        // The fields of an update in Patch: read into it, and allowed to be left out',
        '        services.ConfigureHttpJsonOptions(options =>',
        '        {',
        '            options.SerializerOptions.Converters.Add(new PatchJson());',
        '            options.SerializerOptions.TypeInfoResolver = (options.SerializerOptions.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver())',
        '                .WithAddedModifier(PatchJson.LeaveOut);',
        '        });',
      ],
      '        // A value that cannot be read is thrown, so ApiErrors answers it as a problem detail',
      '        services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);',
      auth ? '        services.AddApiSecurity(configuration);' : '        services.AddAuthorization();',
      plan.container !== 'aspnet' &&
        written.map(
          (resource) =>
            `        services.AddScoped<${resource.controller}>(); // TODO: register what ${resource.controller} takes (${resource.dependencies.map((dependency) => dependency.type).join(', ') || 'nothing'})`,
        ),
      written.map((resource) => `        services.AddScoped<${operationsInterface(resource)}, ${operationsClass(resource)}>();`),
      '        return services;',
      '    }',
      '',
      '    public static WebApplication UseHttpLayer(this WebApplication app)',
      '    {',
      '        app.UseMiddleware<ApiErrors>();',
      '        app.UseMiddleware<HttpGuard>();',
      auth && ['        app.UseAuthentication();', '        app.UseAuthorization();'],
      written.map((resource) => `        app.Map${endpointsClass(resource)}();`),
      '        return app;',
      '    }',
      '}',
    ]),
  }
}

/** A C# literal of a JSON body: `"""{"a":1}"""`. */
const jsonLiteral = (value: unknown) => `"""${JSON.stringify(value)}"""`

function testFile(resource: PlanResource, plan: HttpPlan, ns: string): GeneratedFile {
  const auth = plan.settings.auth
  const endpoints = writtenEndpoints(resource.endpoints)
  const operations = operationsOf(resource)
  const fakeName = `Fake${operationsClass(resource)}`
  const tests: Line[] = []
  const request = (endpoint: PlanEndpoint, credentials: string | null, body: string | null, url = sampleUrl(endpoint)) => [
    `        using var request = new HttpRequestMessage(HttpMethod.${upperFirst(endpoint.method.toLowerCase())}, ${quoted(url)});`,
    body && `        request.Content = new StringContent(${body}, Encoding.UTF8, "application/json");`,
    credentials && `        ${credentials}`,
    '        using var response = await client.SendAsync(request);',
  ]
  for (const endpoint of endpoints) {
    const json = endpoint.body ? jsonLiteral(sampleBody(endpoint, plan)) : null
    const credentials = endpoint.access === 'public' ? null : 'Authorize(request);'
    const name = upperFirst(endpoint.name)
    tests.push(
      '',
      '    [Fact]',
      `    public async Task ${name}Answers${endpoint.status}()`,
      '    {',
      `        var fake = new ${fakeName}();`,
      '        using var client = await ClientAsync(fake);',
      request(endpoint, credentials, json),
      `        Assert.Equal(${endpoint.status}, (int)response.StatusCode);`,
      `        Assert.Equal(1, fake.Calls);`,
      '    }',
    )
    const page = pageCheck(endpoint)
    if (page) {
      // A long parameter is boxed as a long: the expected values are written as its literals
      const expected = endpoint.arguments.map((value, index) => `${page.expected[index]}${/^long\??$/.test(value.type ?? '') ? 'L' : ''}`)
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}KeepsAPageWithinItsLimits()`,
        '    {',
        `        var fake = new ${fakeName}();`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, credentials, null, page.url),
        `        Assert.Equal(${endpoint.status}, (int)response.StatusCode);`,
        `        Assert.Equal(new object?[] { ${expected.join(', ')} }, fake.Arguments);`,
        '    }',
      )
    }
    for (const error of plan.errors.filter((item) => endpoint.errors.includes(item.kind)))
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}Answers${ERROR_ANSWERS[error.kind].code}On${error.name}()`,
        '    {',
        `        var fake = new ${fakeName} { Throws = (Exception)RuntimeHelpers.GetUninitializedObject(typeof(${error.name})) };`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, credentials, json),
        `        Assert.Equal(${ERROR_ANSWERS[error.kind].code}, (int)response.StatusCode);`,
        '        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);',
        '    }',
      )
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsAnUnknownField()`,
        '    {',
        `        var fake = new ${fakeName}();`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, credentials, jsonLiteral({ ...sampleBody(endpoint, plan), unknownField: true })),
        '        Assert.Equal(400, (int)response.StatusCode);',
        '        Assert.Equal(0, fake.Calls);',
        '    }',
      )
    // The rules are the DTO's own attributes: only a body of a type of the input carries them
    const broken = plan.settings.validation === 'rules' && endpoint.body && 'type' in endpoint.body ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsAValueThatBreaksARule()`,
        '    {',
        `        var fake = new ${fakeName}();`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, credentials, jsonLiteral({ ...sampleBody(endpoint, plan), [broken.name]: broken.value })),
        '        Assert.Equal(422, (int)response.StatusCode);',
        '        Assert.Equal(0, fake.Calls);',
        '    }',
      )
    if (endpoint.body)
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsMalformedJson()`,
        '    {',
        `        using var client = await ClientAsync(new ${fakeName}());`,
        request(endpoint, credentials, '"{\\"unclosed\\": "'),
        '        Assert.Equal(400, (int)response.StatusCode);',
        '    }',
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsATooLargeBody()`,
        '    {',
        `        using var client = await ClientAsync(new ${fakeName}());`,
        request(endpoint, credentials, '"\\"" + new string(\'a\', (int)HttpGuard.MaxBodyBytes) + "\\""'),
        '        Assert.Equal(413, (int)response.StatusCode);',
        '    }',
      )
    if (endpoint.access !== 'public')
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}NeedsCredentials()`,
        '    {',
        `        var fake = new ${fakeName}();`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, null, json),
        '        Assert.Equal(401, (int)response.StatusCode);',
        '        Assert.Equal(0, fake.Calls);',
        '    }',
      )
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsAWrongKey()`,
        '    {',
        `        using var client = await ClientAsync(new ${fakeName}());`,
        request(endpoint, 'request.Headers.Add("X-API-Key", "wrong-key");', json),
        '        Assert.Equal(401, (int)response.StatusCode);',
        '    }',
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsAnExpiredToken()`,
        '    {',
        `        using var client = await ClientAsync(new ${fakeName}());`,
        request(endpoint, 'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles, -60));', json),
        '        Assert.Equal(401, (int)response.StatusCode);',
        '    }',
        '',
        '    [Fact]',
        `    public async Task ${name}RejectsATokenSignedWithAnotherSecret()`,
        '    {',
        `        using var client = await ClientAsync(new ${fakeName}());`,
        request(
          endpoint,
          'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles, 60, "another-secret-with-at-least-32-bytes"));',
          json,
        ),
        '        Assert.Equal(401, (int)response.StatusCode);',
        '    }',
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        '',
        '    [Fact]',
        `    public async Task ${name}NeedsItsRole()`,
        '    {',
        `        var fake = new ${fakeName}();`,
        '        using var client = await ClientAsync(fake);',
        request(endpoint, 'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(["someone-else"]));', json),
        '        Assert.Equal(403, (int)response.StatusCode);',
        '        Assert.Equal(0, fake.Calls);',
        '    }',
      )
  }
  const first = endpoints[0]
  if (first)
    tests.push(
      '',
      '    [Fact]',
      '    public async Task AnUnexpectedErrorHidesItsDetails()',
      '    {',
      `        using var client = await ClientAsync(new ${fakeName} { Throws = new InvalidOperationException("internal detail") });`,
      request(first, first.access === 'public' ? null : 'Authorize(request);', first.body ? jsonLiteral(sampleBody(first, plan)) : null),
      '        Assert.Equal(500, (int)response.StatusCode);',
      '        Assert.DoesNotContain("internal detail", await response.Content.ReadAsStringAsync());',
      '        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());',
      '    }',
    )
  const roles = [...new Set(endpoints.flatMap((endpoint) => endpoint.roles))]
  const fakeMethods = operations.map((endpoint) => {
    const returns = endpoint.returns || 'void'
    const inner = returns.match(/^(?:Value)?Task<(.+)>$/)?.[1]
    const call = `Call(${endpoint.arguments.map((value) => value.name).join(', ')});`
    const body =
      returns === 'void'
        ? call
        : returns === 'Task' || returns === 'ValueTask'
          ? `${call} return ${returns}.CompletedTask;`
          : inner
            ? `${call} return ${returns.startsWith('Value') ? 'ValueTask' : 'Task'}.FromResult<${inner}>(default!);`
            : `${call} return default!;`
    return `    public ${signature(endpoint)} { ${body} }`
  })
  const code = lines(...tests).join('\n')
  return {
    path: `tests/Http.Tests/${endpointsClass(resource)}Tests.cs`,
    content: fileText([
      code.includes('AuthenticationHeaderValue') && 'using System.Net.Http.Headers;',
      code.includes('RuntimeHelpers') && 'using System.Runtime.CompilerServices;',
      'using System.Text;',
      'using Microsoft.AspNetCore.Builder;',
      'using Microsoft.AspNetCore.Hosting;',
      'using Microsoft.AspNetCore.TestHost;',
      'using Microsoft.Extensions.DependencyInjection;',
      'using Microsoft.Extensions.Logging;',
      auth === 'jwt' && ['using Microsoft.IdentityModel.JsonWebTokens;', 'using Microsoft.IdentityModel.Tokens;'],
      `using ${ns};`,
      usingsFor(
        plan,
        [
          ...operations.flatMap((endpoint) => [endpoint.returns, ...endpoint.arguments.map(csType)]),
          ...plan.errors.map((error) => error.name),
        ],
        ns,
      ),
      '',
      'namespace Http.Tests;',
      '',
      xmlDoc(`A fake ${operationsInterface(resource)}: it counts its calls and throws what a test gives it.`),
      `public sealed class ${fakeName} : ${operationsInterface(resource)}`,
      '{',
      '    public Exception? Throws { get; init; }',
      '    public int Calls { get; private set; }',
      '',
      '    public object?[] Arguments { get; private set; } = [];',
      '',
      '    private void Call(params object?[] arguments)',
      '    {',
      '        Calls++;',
      '        Arguments = arguments;',
      '        if (Throws is not null) throw Throws;',
      '    }',
      '',
      fakeMethods,
      '}',
      '',
      xmlDoc(
        `Tests of the endpoints of ${resource.resource} over a fake ${resource.controller}: each status, each domain error, the body checks and who may call them. Written by Controller2API.`,
      ),
      `public class ${endpointsClass(resource)}Tests`,
      '{',
      auth === 'apiKey' && `    private const string ApiKey = ${quoted(TEST_API_KEY)};`,
      auth === 'jwt' && [
        `    private const string Secret = ${quoted(TEST_JWT_SECRET)};`,
        `    private static readonly string[] Roles = [${roles.map(quoted).join(', ')}];`,
      ],
      '',
      `    private static async Task<HttpClient> ClientAsync(${fakeName} fake)`,
      '    {',
      '        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Test" });',
      '        builder.WebHost.UseTestServer();',
      '        builder.Logging.ClearProviders();',
      auth === 'apiKey' && '        builder.Configuration["API_KEYS"] = ApiKey;',
      auth === 'jwt' && '        builder.Configuration["JWT_SECRET"] = Secret;',
      '        builder.Services.AddHttpLayer(builder.Configuration);',
      `        builder.Services.AddSingleton<${operationsInterface(resource)}>(fake);`,
      '        var app = builder.Build();',
      '        app.UseHttpLayer();',
      '        await app.StartAsync();',
      '        return app.GetTestClient();',
      '    }',
      auth === 'apiKey' && [
        '',
        '    private static void Authorize(HttpRequestMessage request) => request.Headers.Add("X-API-Key", ApiKey);',
      ],
      auth === 'jwt' && [
        '',
        "    /// <summary>A token signed with the tests' secret, with these roles.</summary>",
        '    private static string Token(string[] roles, int expiresIn = 60, string secret = Secret)',
        '    {',
        '        var now = DateTime.UtcNow;',
        '        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor',
        '        {',
        '            Subject = new System.Security.Claims.ClaimsIdentity([new System.Security.Claims.Claim("sub", "test")]),',
        '            Claims = new Dictionary<string, object> { ["roles"] = roles },',
        '            NotBefore = now.AddSeconds(Math.Min(0, expiresIn) - 60),',
        '            IssuedAt = now.AddSeconds(Math.Min(0, expiresIn) - 60),',
        '            Expires = now.AddSeconds(expiresIn),',
        '            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)), SecurityAlgorithms.HmacSha256),',
        '        });',
        '    }',
        '',
        '    private static void Authorize(HttpRequestMessage request) => request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(Roles));',
      ],
      tests,
      '}',
    ]),
  }
}

function testProject(plan: HttpPlan): GeneratedFile {
  const folder = projectFolder(plan)
  const reference = `../../${inFolder(folder, `${projectName(plan)}.csproj`)}`
  return {
    path: 'tests/Http.Tests/Http.Tests.csproj',
    content: fileText([
      '<!-- Tests of the HTTP layer written by Controller2API. -->',
      '<Project Sdk="Microsoft.NET.Sdk">',
      '',
      '  <PropertyGroup>',
      `    <TargetFramework>${DOTNET_VERSION}</TargetFramework>`,
      '    <Nullable>enable</Nullable>',
      '    <ImplicitUsings>enable</ImplicitUsings>',
      '    <IsPackable>false</IsPackable>',
      '    <!-- xunit v3 runs as a program, on Microsoft.Testing.Platform (global.json) -->',
      '    <OutputType>Exe</OutputType>',
      '  </PropertyGroup>',
      '',
      '  <ItemGroup>',
      '    <FrameworkReference Include="Microsoft.AspNetCore.App" />',
      `    <PackageReference Include="Microsoft.AspNetCore.TestHost" Version="${ASPNET_PACKAGES}" />`,
      '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.*" />',
      '    <PackageReference Include="xunit.v3" Version="4.0.*" />',
      '    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.*" />',
      '  </ItemGroup>',
      '',
      '  <ItemGroup>',
      '    <Using Include="Xunit" />',
      '  </ItemGroup>',
      '',
      '  <ItemGroup>',
      '    <!-- TODO: if your project file is elsewhere or has another name, change this path -->',
      `    <ProjectReference Include="${reference}" />`,
      '  </ItemGroup>',
      '',
      '</Project>',
    ]),
  }
}

function applicationFiles(plan: HttpPlan, folder: string, ns: string): GeneratedFile[] {
  const auth = plan.settings.auth
  return [
    {
      path: inFolder(folder, `${projectName(plan)}.csproj`),
      content: fileText([
        '<!-- The minimal ASP.NET Core application around the HTTP layer, written by Controller2API. -->',
        '<Project Sdk="Microsoft.NET.Sdk.Web">',
        '',
        '  <PropertyGroup>',
        `    <TargetFramework>${DOTNET_VERSION}</TargetFramework>`,
        '    <Nullable>enable</Nullable>',
        '    <ImplicitUsings>enable</ImplicitUsings>',
        '  </PropertyGroup>',
        auth === 'jwt' && [
          '',
          '  <ItemGroup>',
          `    <PackageReference Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="${ASPNET_PACKAGES}" />`,
          '  </ItemGroup>',
        ],
        '',
        '</Project>',
      ]),
    },
    {
      path: inFolder(folder, 'Program.cs'),
      content: fileText([
        `using ${ns};`,
        '',
        '// Starts the API: dotnet run. Written by Controller2API: the minimal ASP.NET Core application around the HTTP layer.',
        'var builder = WebApplication.CreateBuilder(args);',
        'builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = HttpGuard.MaxBodyBytes);',
        'builder.Services.AddHttpLayer(builder.Configuration);',
        '// TODO: register what the controllers take (their services and repositories)',
        '',
        'var app = builder.Build();',
        'app.UseHttpLayer();',
        'app.Run();',
        '',
        '/// <summary>The entry point, visible to the tests.</summary>',
        'public partial class Program;',
      ]),
    },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
        '',
        '# Address the API listens on',
        'ASPNETCORE_URLS=http://0.0.0.0:8080',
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
    { path: '.gitignore', content: fileText(['bin/', 'obj/', '.env', '.vs/', '.idea/']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function aspnetNeeds(plan: HttpPlan): string[] {
  const { layer } = namespaces(plan)
  return lines(
    `Your project uses the Web SDK (\`Microsoft.NET.Sdk.Web\`) or references \`Microsoft.AspNetCore.App\`${plan.settings.auth === 'jwt' ? ', and the package `Microsoft.AspNetCore.Authentication.JwtBearer`' : ''}.`,
    `In \`Program.cs\`: \`builder.Services.AddHttpLayer(builder.Configuration)\` and \`app.UseHttpLayer()\` (namespace \`${layer}\`).`,
    plan.container !== 'aspnet' && 'Register what each controller takes (its services and repositories) in the container.',
    'The tests run on Microsoft.Testing.Platform: if your solution already has a `global.json`, add `"test": { "runner": "Microsoft.Testing.Platform" }` to it instead of taking this one.',
    `The tests reference \`${inFolder(projectFolder(plan), `${projectName(plan)}.csproj`)}\`; change the path in \`tests/Http.Tests/Http.Tests.csproj\` if yours is elsewhere.`,
    plan.settings.auth === 'apiKey' && 'The accepted keys in the configuration value or environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the ASP.NET Core HTTP layer of a plan. */
export function writeAspnet(plan: HttpPlan): GeneratedFile[] {
  const { layer } = namespaces(plan)
  const folder = projectFolder(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const security = securityFile(plan, folder, layer)
  const files: GeneratedFile[] = [
    layerFile(plan, folder, layer),
    ...written.flatMap((resource) => [operationsFile(resource, plan, folder, layer), endpointsFile(resource, plan, folder, layer)]),
    errorsFile(plan, folder, layer),
    guardFile(folder, layer),
    ...(usesPatch(plan) ? [patchFile(plan, folder, layer)] : []),
    ...(plan.settings.validation === 'rules' ? [rulesFile(folder, layer)] : []),
    ...(security ? [security] : []),
    testProject(plan),
    // xunit v3 runs on Microsoft.Testing.Platform, which `dotnet test` uses when global.json says so
    { path: 'global.json', content: `${JSON.stringify({ test: { runner: 'Microsoft.Testing.Platform' } }, null, 2)}\n` },
    ...written.map((resource) => testFile(resource, plan, layer)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, folder, layer))
  return files
}
