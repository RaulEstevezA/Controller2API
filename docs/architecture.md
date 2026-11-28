# Architecture

Controller2API writes the HTTP layer of controllers a program already has. Everything runs locally, in the browser or in the desktop version; there is no backend. The user's code is read by hand-written parsers and is never executed, and every proposal comes from explicit, deterministic rules that can be explained.

The tool is being rebuilt for this role. Only the screen exists for now; each stage below arrives in its own phase, in the web core and in its desktop mirror, with shared cases.

```text
Controllers (code, controller-contract) ──► Reading ──► Operations ──► Endpoint design ──► HTTP layer ──► Export
                                                            │               ▲      │
                                                         confidence    user edits  └──► OpenAPI contract
                                                         and reasons  (undo/redo)
```

| Stage | Input | Output | Folder |
|---|---|---|---|
| Reading | The controllers' code in Python, Java, PHP, C# or TypeScript, and CRUD2Controller's `controller-contract.json` when there is one | The controllers, their operations, parameters, returns and errors | `web/src/core/` |
| Analysis | Controllers | What each operation is (get, list, create, update, delete, custom…), with its confidence and reason; HTTP the controller already has | `web/src/core/` |
| Endpoint design | Analysis + user edits | Routes, verbs, status codes, access per resource and per endpoint, pagination, filters, sorting | `web/src/core/` |
| Generation | Design + settings (framework of the controllers' language, authentication, validation, own application or not) | The HTTP layer: one adapter per resource that calls the controller, errors to status codes, authentication, tests; the minimal application when there is none | `web/src/core/` |
| Contract | Design | OpenAPI document | `web/src/core/` |
| Export | Files | ZIP, single file, OpenAPI file | `web/src/core/` |

A new framework is a new generator registered next to the others; it never changes the stages around it.

## Folders

```text
.github/workflows/          CI (with a dependency audit) and the desktop releases
docs/                       Architecture, decisions and verification
web/                        The web application (React + TypeScript + Vite)
├── public/                 Static files served as they are (favicon)
└── src/
    ├── app/                Interface logic without React: workspace parts, motion fallback, links, desktop download
    ├── components/         React components, one CSS file each (BEM names)
    │   ├── layout/         Header, presentation, workspace, links and footer shared by every tool
    │   └── common/         Pane and tab keys
    ├── i18n/               English and Spanish texts
    └── styles/             Design tokens and the site's fade in, copied from personal_web_style
desktop/                    The desktop version (Python + PySide6)
├── controller2api/
│   ├── ui/                 The window: presentation, panes, texts and theme
│   └── assets/             Icon (same SVG as web/public/favicon.svg)
├── packaging/              PyInstaller spec, launcher, smoke test, .icns and .ico built from the icon
└── tests/                  Desktop tests
shared/
└── test-cases/             Language-neutral cases both versions must pass (from the first function of the core)
```

`web/src/core/` (pure TypeScript, no React or browser APIs, tested in Node) and its mirror `desktop/controller2api/core/` come back with the first stage, reading the controllers.
