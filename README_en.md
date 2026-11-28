# Controller2API

Controller2API creates the REST API of the controllers a program already has. You review every endpoint before it is written, and it writes only the HTTP layer: routes, the translation of errors into status codes, authentication, validation, tests and the OpenAPI contract. Everything happens on your side, in the browser: what you paste or open is not sent anywhere, and the code is read, never run.

> [!IMPORTANT]
> Controller2API is being rebuilt for this role and does not read or write anything yet. Until November 2026 it turned data models into whole projects; that work now belongs to [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) and [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller). This page describes what it is being built to do.

```text
Paste or open the controllers  →  Review the proposed endpoints  →  Choose the framework and options  →  Download the HTTP layer
```

## What it will do

1. **Reads controllers**, written by hand or by CRUD2Controller, in Python, Java, PHP, C# or TypeScript. The `controller-contract.json` CRUD2Controller writes is read as it is; hand-written code gets a confidence state and a reason for each operation.
2. **Proposes the endpoints**: one per operation (`GET /products`, `GET /products/{id}`, `POST`, `PUT`, `PATCH`, `DELETE`), and operations that are not CRUD as actions (`POST /orders/{id}/archive`).
3. **Lets you decide what the API may do** with each resource: read, create, change, delete. Nothing is exposed until you have reviewed it.
4. **Writes the HTTP layer** in the framework of the controllers' language, without touching your controllers: a thin adapter per resource that calls them and turns their errors into `404`, `409` or `422`. If you do not have an application of that framework yet, it also writes the minimal one that starts.
5. **Takes care of security**: what can be done well is done (authentication, roles per endpoint, unknown fields rejected, size and page limits, errors without internal details, closed CORS); what cannot be decided from the code, such as whether an object belongs to the caller, is marked in the code and in the tool.

## Frameworks

| Language | Frameworks |
|---|---|
| Python | FastAPI, Django REST Framework |
| Java | Spring Boot |
| PHP | Laravel, Symfony |
| C# | ASP.NET Core |
| TypeScript | Express, NestJS |

A framework is only offered for controllers of its own language, and a combination is only marked as verified after a generated project has been built, run and called in Docker ([docs/verification.md](./docs/verification.md)).

Generated code is written in English. It is a starting point to review, not the promise of a production-ready service.

## Versions

- **Web**: React + TypeScript + Vite, in the browser.
- **Desktop**: Python + PySide6, the same tool as an installable app, checked with the same cases of `shared/test-cases/` ([desktop/README_en.md](./desktop/README_en.md)).

## Development

The web version is in `web/`:

```bash
cd web
npm install
npm run dev      # development server
npm run check    # types, lint, format and tests
npm run build    # production build, served from /tools/Controller2API/
```

How the code is organized, and why: [docs/architecture.md](./docs/architecture.md) and [docs/decisions.md](./docs/decisions.md).

## Suggestions

Ideas for improvements, bugs or a framework you would like Controller2API to write for: write to [contact.raulesteveza@gmail.com](mailto:contact.raulesteveza@gmail.com).

## Developer

**Raul Estevez**

- [Personal Website](https://raulesteveza.github.io/)
- [LinkedIn Profile](https://www.linkedin.com/in/raulesteveza/)

## License

[MIT](./LICENSE)
