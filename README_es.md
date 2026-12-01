# Controller2API

Controller2API crea la API REST de los controladores que ya tiene un programa. Revisas cada endpoint antes de que se escriba, y escribe solo la capa HTTP: rutas, la traducción de errores a códigos de estado, autenticación, validación, pruebas y el contrato OpenAPI. Todo ocurre en tu lado, en el navegador: lo que pegas o abres no se envía a ningún sitio, y el código se lee, nunca se ejecuta.

Es la última herramienta de una serie: [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) escribe el acceso a datos, [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller) los controladores sobre él, y Controller2API su API REST. También acepta controladores escritos a mano.

```text
Pegar o abrir los controladores  →  Revisar los endpoints propuestos  →  Elegir el framework y las opciones  →  Descargar la capa HTTP
```

## Qué hace

1. **Lee controladores**, escritos a mano o por CRUD2Controller, en Python, Java, PHP, C# o TypeScript. El `controller-contract.json` que escribe CRUD2Controller se toma tal cual; el código escrito a mano recibe un estado de confianza y un motivo en cada operación.
2. **Propone los endpoints**: uno por operación (`GET /products`, `GET /products/{id}`, `POST`, `PUT`, `PATCH`, `DELETE`), y las operaciones que no son CRUD como acciones (`POST /orders/{id}/archive`).
3. **Te deja decidir qué puede hacer la API** con cada recurso: leer, crear, cambiar, borrar. Nada se expone hasta que lo has revisado.
4. **Escribe la capa HTTP** en el framework del lenguaje de los controladores, sin tocarlos: un adaptador fino por recurso que los llama y convierte sus errores en `404`, `409` o `422`. Si todavía no tienes una aplicación de ese framework, escribe también la mínima que arranca.
5. **Cuida la seguridad**: lo que se puede hacer bien, se hace (autenticación, roles por endpoint, campos desconocidos rechazados, límites de tamaño y de página, errores sin detalles internos, CORS cerrado); lo que no se puede decidir desde el código, como si un objeto es de quien llama, se marca en el código y en la herramienta.

## Frameworks

| Lenguaje | Frameworks |
|---|---|
| Python | FastAPI, Django REST Framework |
| Java | Spring Boot |
| PHP | Laravel, Symfony |
| C# | ASP.NET Core |
| TypeScript | Express, NestJS |

Solo se ofrece un framework para controladores de su propio lenguaje, y una combinación solo aparece como verificada después de compilar, probar, arrancar y escanear un proyecto generado en Docker ([docs/verification.md](./docs/verification.md)). Hoy están verificados todos los frameworks con cada autenticación (ninguna, clave de API, JWT con roles) y cada nivel de validación, y la cadena completa DB2CRUD → CRUD2Controller → Controller2API con cada framework.

Lo que descargas:

- La capa HTTP, junto a tus controladores, y la aplicación mínima del framework si aún no la tienes.
- `openapi.json` (OpenAPI 3.1), que describe exactamente lo que se expone.
- Las pruebas de la capa, sobre un controlador falso: no necesitan tus servicios ni una base de datos.
- `HTTP-LAYER.md`: qué se ha escrito, qué te queda (cada `TODO`) y la seguridad que depende de tu negocio o de dónde se despliegue la API.

El código generado se escribe en inglés. Es un punto de partida que hay que revisar, no la promesa de un servicio listo para producción.

## Versiones

- **Web**: React + TypeScript + Vite, en el navegador.
- **Escritorio**: Python + PySide6, la misma herramienta como aplicación instalable, comprobada con los mismos casos de `shared/test-cases/` ([desktop/README_es.md](./desktop/README_es.md)).

## Desarrollo

La versión web está en `web/`:

```bash
cd web
npm install
npm run dev      # servidor de desarrollo
npm run check    # tipos, lint, formato y tests
npm run build    # build de producción, servido desde /tools/Controller2API/
```

Cómo está organizado el código, y por qué: [docs/architecture.md](./docs/architecture.md) y [docs/decisions.md](./docs/decisions.md).

## Sugerencias

Ideas de mejora, errores o un framework para el que te gustaría que Controller2API escribiera: escribe a [contact.raulesteveza@gmail.com](mailto:contact.raulesteveza@gmail.com).

## Desarrollador

**Raul Estevez**

- [Web personal](https://raulesteveza.github.io/)
- [Perfil de LinkedIn](https://www.linkedin.com/in/raulesteveza/)

## Licencia

[MIT](./LICENSE)
