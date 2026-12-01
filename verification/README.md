# Verification

Checks that the HTTP layer Controller2API writes builds, passes its own tests and holds up to a security scan, with the real tools of each framework, in Docker. A combination of framework, authentication and validation is recorded as verified (`web/src/core/generate/verified.ts` and its desktop mirror) only after it passes here.

```bash
verification/run.sh                 # every scenario and every chain
verification/run.sh fastapi-        # the scenarios whose id starts with fastapi-
verification/run.sh chain-          # only the whole chain
SCAN=all verification/run.sh        # and a ZAP scan of every project, not only the usual ones
```

Requires Node 22.18 or later, Python 3 and Docker. Downloads are cached in Docker volumes between runs; the first run takes a while.

## What runs

**Scenarios** (`scenarios.mjs`): each framework with every authentication (none, API key, JWT with roles) and every validation level (HTTP only, HTTP and the rules of the DTO, none): 72 projects. Their inputs are in `projects/`: controllers written by hand, with their types, errors and services, and DTOs with rules so that the validation of rules is tested too. `generate.mjs` writes each one to `.work/<scenario>/` with the same core the web version runs, as a user would after confirming every resource, with the minimal application.

**The whole chain** (`chain.mjs`): for each framework, a CRUD DB2CRUD generated (its shared outputs), the controllers CRUD2Controller writes over it with its `controller-contract.json` (its core), and the HTTP layer over those, with JWT, the rules of the DTO and the minimal application. The sibling repositories are only read (`../DB2CRUD` and `../CRUD2Controller`, or `DB2CRUD_DIR` and `CRUD2CONTROLLER_DIR`). The CRUD's and the controllers' own tests are left out: they may need a database, and they are those tools' to verify. Where the layer writes a file the CRUD already has (its manifest of dependencies, its `.gitignore`), the two are merged as a user would, and the file is listed in `.clashes`. Two chains avoid what the layer does not read yet: Spring Boot uses a CRUD without `Patch<T>` in its updates, and Laravel leaves out a resource whose body is an Eloquent model (`chain.mjs` says why at each one).

**Each project** is then run by `runners/<framework>.sh` in a clean container:

| Framework | Image | Build and tests | Dependency audit |
|---|---|---|---|
| FastAPI, Django REST framework | `python:3.12-slim` | pytest, deprecation warnings as errors | `pip-audit` |
| Express, NestJS | `node:24-slim` | `tsc --noEmit`, Vitest + Supertest; NestJS also builds as it starts | `npm audit --omit=dev` (high and above) |
| Spring Boot | `maven:3.9-eclipse-temurin-21` | `mvn test` (MockMvc) | Maven's own resolution (an OWASP dependency check needs too large a download for each run) |
| ASP.NET Core | `mcr.microsoft.com/dotnet/sdk:10.0` | build with warnings as errors, xUnit over TestServer | `dotnet list package --vulnerable` |
| Laravel, Symfony | `composer:2` | PHPUnit | `composer audit` |

The tests are the project's own (decision 26): every endpoint over a fake controller, the status of each domain error, missing and wrong credentials, a role that is not allowed, an expired or badly signed token, unknown fields, a value that breaks a rule, malformed JSON, a body over the limit, and a server error that reveals nothing internal.

**The security scan** (`scan.sh`, decision 29) starts the API in a container and runs an OWASP ZAP API scan from its `openapi.json`, with a valid API key and a token with every role, so it gets past the authentication to the bodies and the errors. The controllers of the minimal application are the user's to build (`TODO`); for the scan they are built with nothing behind them, so a call that reaches one is answered as an unexpected error, which is part of what the scan checks. Any warning fails, except what `zap_check.py` allows, each with its reason: a 500 whose only evidence is its status (the controllers are built with nothing behind them, so reaching one fails on purpose; whether its answer shows any detail is checked by another rule and by the tests), HTML answered to a request without a path, which the server refuses before the application, and the rules `zap-rules.tsv` ignores. By default it scans one scenario per framework (JWT and the rules of the DTO) and every chain; `SCAN=all` scans every project.

`run.sh` prints one line per project and fails when any of them does; each project's log is `.work/<id>/.verification.log`, and the scan's report `.work/<id>/.zap-report.html`.
