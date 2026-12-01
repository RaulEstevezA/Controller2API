# Architecture

Controller2API writes the HTTP layer of controllers a program already has. Everything runs locally, in the browser or in the desktop version; there is no backend. The user's code is read by hand-written parsers and is never executed, and every proposal comes from explicit, deterministic rules that can be explained.

Each stage is in the web core and in its desktop mirror, and both pass the same shared cases (`shared/test-cases/`), the whole way from the controllers' files to the generated files included (`generate.projectOf`).

```text
Controllers (code, controller-contract) ──► Reading ──► Operations ──► Endpoint design ──► HTTP layer ──► Export
                                                            │               ▲      │
                                                         confidence    user edits  └──► OpenAPI contract
                                                         and reasons  (undo/redo)
```

| Stage | Input | Output | Folder |
|---|---|---|---|
| Reading | The controllers' code in Python, Java, PHP, C# or TypeScript, and CRUD2Controller's `controller-contract.json` when there is one | The controllers, their operations, parameters, returns and errors | `core/code/`, `core/importers/`, `core/surface/` |
| Analysis | Controllers | What each operation is (get, list, create, update, delete, custom…), with its confidence and reason; HTTP the controller already has | `core/analysis/` |
| Endpoint design | Analysis + user edits | Routes, verbs, status codes, access per resource and per endpoint, and the checks of the design (repeated routes, path values that do not fit, security) | `core/design/` |
| Plan | Design + settings (framework of the controllers' language, authentication, validation, own application or not, default access) | The same plan for every framework: each endpoint with its values, body, answer and errors; the types and their rules; where each name lives | `core/generate/plan.ts` |
| Generation | Plan | The HTTP layer: one adapter per resource that calls the controller, errors to status codes, authentication, the body limit and security headers, tests over a fake controller; the minimal application when there is none; `HTTP-LAYER.md` | `core/generate/` (one writer per framework, in a registry) |
| Contract | Plan | OpenAPI 3.1 document | `core/openapi/` |
| Export | Files | ZIP, single file | `core/export/` |

A new framework is a new writer registered next to the others (`core/generate/registry.ts`); it never changes the stages around it.

## Folders

```text
.github/workflows/          Checks and publishing of the web (with a dependency audit), and the desktop releases
docs/                       Architecture, decisions and verification
web/                        The web application (React + TypeScript + Vite)
├── public/                 Static files served as they are (favicon)
└── src/
    ├── app/                Interface logic without React: reading the input, the whole way to the files, downloads,
    │                       workspace parts, motion fallback, links
    ├── components/         React components, one CSS file each (BEM names)
    │   ├── layout/         Header, presentation, workspace, links and footer shared by every tool
    │   ├── common/         Pane, code editor, tab keys
    │   ├── controllers/    The Controllers pane: code and contract, open, drop, detect
    │   ├── endpoints/      The Endpoints pane: access per resource, each endpoint editable, undo and redo
    │   └── project/        The Project pane: settings, warnings, file tree and viewer, copy and download
    ├── core/               The stages above, without React or browser APIs, tested in Node
    ├── examples/           The built-in examples
    ├── hooks/              History (undo/redo), stored settings, copy
    ├── i18n/               English and Spanish texts
    └── styles/             Design tokens and the site's fade in, copied from personal_web_style
desktop/                    The desktop version (Python + PySide6)
├── controller2api/
│   ├── core/               The mirror of web/src/core/
│   ├── ui/                 The window: presentation, panes, texts and theme
│   └── assets/             Icon (same SVG as web/public/favicon.svg)
├── packaging/              PyInstaller spec, launcher, smoke test, .icns and .ico built from the icon
└── tests/                  Desktop tests
shared/
└── test-cases/             Language-neutral cases both versions must pass
verification/               The generated projects built, tested and scanned in Docker (docs/verification.md)
```
