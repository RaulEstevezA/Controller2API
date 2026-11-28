# Decisions

Choices that shape the project, with the reason, so they are not undone by accident.

| Decision | Reason |
|---|---|
| Controller2API only writes the HTTP layer of existing controllers (November 2026) | Each tool of the suite does one thing. Data access is DB2CRUD's and controllers are CRUD2Controller's; until then this repository turned data models into whole projects, as Model2API |
| Controllers without HTTP get an adapter of their own per resource, which calls them and turns their domain errors into status codes (`NotFound` → 404, `Conflict` → 409, `ValidationFailed` → 422) | It is the usual shape when the controller knows nothing of HTTP, it works the same in every framework, and the user's files are never edited |
| Controllers that already have routes are respected; missing routes are added and mismatches are reported | Rewriting code the user may have changed by hand is fragile |
| Only the frameworks of the controllers' language are offered: FastAPI and Django REST Framework (Python), Spring Boot (Java), Laravel and Symfony (PHP), ASP.NET Core (C#), Express and NestJS (TypeScript) | The same five languages as CRUD2Controller; mixing languages would mean rewriting the controllers |
| The user says whether they already have an application of the framework: if so, only the HTTP layer; if not, also the minimal application that starts | Someone with an application only adds routes; someone coming from DB2CRUD and CRUD2Controller has code without a framework |
| The routes follow the structure the controllers already have; there is no architecture setting | Only the HTTP layer is written, so the rest of the structure is the user's |
| Validation has three levels, chosen by the user: HTTP only (default), HTTP and the rules of the DTOs, none | CRUD2Controller already validates with the rules of the DTOs; checking the request at the HTTP level is the usual default, and validating twice is optional |
| What the API may do with each resource (read, create, change, delete) starts in review | Exposing data is a decision of the user; a recommendation is shown, never applied on its own |
| Security that can be done well is done; what cannot be decided from the code is marked in the generated code and in the tool | For example, whether an object belongs to the caller depends on the business: a security `TODO` in each operation with a key, and a warning next to the resource |
| No backend | The code may be private; everything Controller2API does fits in the browser (personal_web_style `UX_GUIDE.md`, local processing) |
| A desktop version in Python + PySide6, mirroring the web core | Same as the other tools of the suite; both versions pass the cases in `shared/test-cases/` |
| The skeleton of both versions comes from CRUD2Controller | It is the newest version of the suite's common screen, with the site's fade in, and its code reader already reads classes and methods in the five languages |
| Hand-written parsers, deterministic rules, no AI | Every proposal must be repeatable and explainable; the code is never executed |
| Pending decisions are never applied on their own | The generated code leaves a `TODO` where a pending decision goes (personal_web_style `patterns/confidence-states.md`) |
| Generated code is written in English | It is read by any developer; the interface language does not change the output |
| A combination is shown as verified only after a generated project has been built, run and called in Docker | Producing files is not proof that they work |
| Cloudflare Web Analytics only counts visits | It is the site-wide beacon of personal_web_style `PUBLISHING.md`; it does not see the code, and nothing about it is shown in the interface |
