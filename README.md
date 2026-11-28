# Controller2API

Client-side tool that creates the REST API of the controllers a program already has: the routes, the translation of errors into status codes, authentication, validation, tests and the OpenAPI contract, in the framework of the controllers' language, **without sending anything to a server**.

> [!IMPORTANT]
> Controller2API is being rebuilt for this role and does not read or write anything yet. Until November 2026 it turned data models into whole projects; that work now belongs to [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) and [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller). Progress is in the [changelog](./CHANGELOG.md).

- 🇬🇧 **English:** [Full documentation](./README_en.md)
- 🇪🇸 **Español:** [Documentación completa](./README_es.md)

## What is this repository?

Controller2API reads controllers written by hand or by CRUD2Controller, proposes an endpoint for each operation and lets you decide what the API may read, create, change or delete. Then it writes only the HTTP layer, for FastAPI, Django REST Framework, Spring Boot, Laravel, Symfony, ASP.NET Core, Express or NestJS. It never writes controllers, services, repositories or persistence.

There are two versions, checked by shared test cases:

- **Web**: React + TypeScript, in the browser.
- **Desktop**: Python + PySide6, with the same features and the same files.

It is the last tool of the chain [Api2Class](https://github.com/RaulEstevezA/Api2Class) → [Mapper](https://github.com/RaulEstevezA/Mapper) → [Model2DB](https://github.com/RaulEstevezA/Model2DB) → [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) → [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller) → Controller2API, and works on its own as well.

## Suggestions

Ideas for improvements, bugs or a framework you would like Controller2API to write for: write to [contact.raulesteveza@gmail.com](mailto:contact.raulesteveza@gmail.com).

## Developer

**Raul Estevez**

- [Personal Website](https://raulesteveza.github.io/)
- [LinkedIn Profile](https://www.linkedin.com/in/raulesteveza/)

## License

[MIT](./LICENSE)
