# Shared

Language-neutral resources used by both the web (TypeScript) and desktop (Python) versions.

## test-cases/

Cases that define the expected behavior of the core. The web suite and the desktop suite read the same files, so if one version behaves differently, its tests fail.

| Folder | What it checks |
|---|---|
| `calls/<module>.<function>.json` | Arguments of a core function and the result it gives, as JSON |

| Function | What it covers |
|---|---|
| `words.words`, `words.singular` | How names are split into words and made singular, which every rule compares |
| `shape.resultShape` | The shape of what an operation returns |
| `registry.detectLanguage` | Which language a text is written in |
| `registry.readSurface` | The code of the five languages read into the controller surface |
| `input.readControllers` | From the input of the Controllers pane (code, language, CRUD2Controller's contract) to the analysis, the contract applied and the HTTP each controller declares |
| `design.designOf`, `words.plural` | The proposed endpoints with the user's edits, and the checks of the design |
| `generate.projectOf` | The whole way from the controllers' files, the user's edits and the settings to every file of the HTTP layer, in the eight frameworks |

## Data

`vocabularies.json` (what each language says about controllers) and `examples.json` (the built-in examples) are written by the web version and copied into the desktop package, which reads them; both versions' tests check they are the same.

In the files, a missing key is `undefined` and `null` is `null`.

## Updating the cases

When the web version changes on purpose, write the results again from what it does now, then copy the data to the desktop package:

```bash
cd web
UPDATE_SHARED=1 npx vitest run src/core/shared.test.ts
cp ../shared/vocabularies.json ../desktop/controller2api/core/surface/
cp ../shared/examples.json ../desktop/controller2api/
```

Then review the diff and port the change to `desktop/` until its tests pass.

## How it maps to each version

Shared logic lives in a `core/` folder in each version, with no interface code:

- Web: `web/src/core/` (TypeScript)
- Desktop: `desktop/controller2api/core/` (Python)
