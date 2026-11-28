# Shared

Language-neutral resources used by both the web (TypeScript) and desktop (Python) versions.

## test-cases/

Cases that define the expected behavior of the core. The web suite and the desktop suite read the same files, so if one version behaves differently, its tests fail.

There are no cases yet: Controller2API is being rebuilt to read controllers instead of data models, and the cases come back with the first function of the new core (reading controllers). They follow the layout CRUD2Controller uses:

| Folder | What it checks |
|---|---|
| `calls/<module>.<function>.json` | Arguments of a core function and the result it gives, as JSON |

In the files, a missing key is `undefined` and `null` is `null`.

## How it maps to each version

Shared logic lives in a `core/` folder in each version, with no interface code:

- Web: `web/src/core/` (TypeScript)
- Desktop: `desktop/controller2api/core/` (Python)
