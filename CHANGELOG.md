# Changelog

Notable changes to Controller2API, the web and the desktop version together. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). Desktop releases are tagged `v<version>` and published on [Releases](https://github.com/RaulEstevezA/Controller2API/releases).

## [Unreleased]

## [0.1.0] - 2026-12-01

The first version of Controller2API as it is now. Until November 2026 this repository turned data models into whole API projects (as Model2API); that role now belongs to [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) and [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller), and Controller2API writes only the HTTP layer of existing controllers.

### Added

- Web and desktop: reading controllers written by hand or by CRUD2Controller in Python, Java, PHP, C# and TypeScript, with its `controller-contract.json`, and the HTTP the controllers already declare.
- Web and desktop: the Endpoints pane: an endpoint proposed for each operation, what the API may do with each resource waiting for confirmation, each endpoint editable (included, verb, path, kind, who may call it), the checks of the design and its security warnings, with undo and redo.
- Web and desktop: the Project pane, which writes the HTTP layer in FastAPI, Django REST framework, Spring Boot, Laravel, Symfony, ASP.NET Core, Express or NestJS: an adapter per resource that calls the controller and turns its errors into 404, 409 and 422; an API key or JWT with roles; three validation levels; a body limit, security headers and errors without internal details; tests over a fake controller; `openapi.json`; `HTTP-LAYER.md` with what is left to the user; and the minimal application when there is none. Copy a file, or download it or the whole project as a .zip.
- Web: it opens with the controllers CRUD2Controller hands over (its button to do so is not shown yet), saying where they come from.
- The fields of a partial update of DB2CRUD (`Patch<T>`) are read in Spring Boot, ASP.NET Core, Laravel and Symfony, and an Eloquent model can be a request body.
- When the minimal application is written, the Project pane and `HTTP-LAYER.md` say which of its files to merge into the project's own instead of replacing them.
- Verification in Docker of every framework with every authentication and validation level, of the whole chain DB2CRUD → CRUD2Controller → Controller2API, with the audit of each project's dependencies and an OWASP ZAP scan of the started API.
- Web and desktop: the screen of the tool, taken from CRUD2Controller: the presentation, the Controllers, Endpoints and Project panes, the links and the footer, in English and Spanish.
- Web: the fade of the website when the page opens or closes and when the language changes, with the header and the footer kept still, and the folded lists opening and closing smoothly; nothing moves with reduced motion.
- New icon: a controller that opens into its routes, the mirror of CRUD2Controller's.
- CI fails on known vulnerabilities in the web and desktop dependencies.

### Removed

- Reading data models, proposing resources from them, persistence, and the generators of Ktor, Axum and Vapor, with their shared cases and their Docker verification.

[Unreleased]: https://github.com/RaulEstevezA/Controller2API/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/RaulEstevezA/Controller2API/releases/tag/v0.1.0
