/**
 * Interface texts in English and Spanish.
 *
 * `en` defines the shape of the texts; `es` must have exactly the same keys, which the `Messages` type
 * checks. To add a text, add it to both. Texts that depend on a value are functions.
 */

import type { WorkspacePart } from '../app/workspaceParts.ts'
import type { ReadErrorCode } from '../core/code/reader.ts'
import type { LanguageId } from '../core/surface/types.ts'
import type { ExampleId } from '../examples/index.ts'

/** A number with the language's thousands separator. */
const number = (locale: string) => (value: number) => value.toLocaleString(locale)
const en$ = number('en')
const es$ = number('es')

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** Languages of the interface, in the order the language switcher shows them. */
export const languages = ['en', 'es'] as const

export type Language = (typeof languages)[number]

const en = {
  languageLabel: 'Language',
  processedLocally: 'Processed locally',
  tagline: 'Create the REST API of the controllers a program already has',
  introDescription:
    'Paste or open your controllers, written by hand or by CRUD2Controller. Controller2API proposes an endpoint for each operation, lets you choose what the API may read, create, change or delete, and writes the HTTP layer in the framework of your language: routes, errors, authentication, tests and the OpenAPI contract.',
  examplesLabel: 'Try an example',
  examples: { shop: 'Online shop (Java)', library: 'Library (Python)', tasks: 'Tasks (NestJS)' } satisfies Record<ExampleId, string>,
  exampleDescriptions: {
    shop: 'A controller of CRUD2Controller with its DTOs and its contract',
    library: 'Two controllers of CRUD2Controller; one operation waits for review',
    tasks: 'A hand-written NestJS controller that already declares some routes',
  } satisfies Record<ExampleId, string>,
  confirmReplace: 'The code in the Controllers pane will be replaced by the example. Continue?',
  codeLanguageLabel: 'Language of the code',
  languageAuto: 'Detect',
  languageNames: { python: 'Python', typescript: 'TypeScript', java: 'Java', csharp: 'C#', php: 'PHP' } satisfies Record<
    LanguageId,
    string
  >,
  openFile: 'Open',
  clear: 'Clear',
  dropFile: 'Drop the file to open it',
  fileTooLarge: (name: string) => `“${name}” is larger than 5 MB.`,
  fileError: (name: string) => `“${name}” could not be read.`,
  inputSectionsLabel: 'What to read',
  inputSections: { code: 'Code', contract: 'Contract' },
  codeInputLabel: 'Controllers to read',
  codePlaceholder:
    'Paste your controllers here, with the types they take and return (Python, TypeScript, Java, C# or PHP), or drop the file…',
  contractInputLabel: "CRUD2Controller's controller-contract to read",
  contractPlaceholder:
    'Optional: when the controllers come from CRUD2Controller, paste or open its controller-contract.json. What it says of each operation is taken as sure; the code still gives what they take and return.',
  contractWaitCode: 'The contract is read once the code can be read.',
  contractWaiting: 'Optional: without it, what each operation does is read from the code.',
  contractSummary: (count: number) => `${en$(count)} ${plural(count, 'operation', 'operations')} of the code made sure by the contract`,
  contractErrors: {
    notJson: 'It is not JSON.',
    notContract: 'It is not a controller-contract of CRUD2Controller.',
    newerVersion: 'It is of a newer version than this tool reads.',
    language: 'It is of a project in another language.',
  } satisfies Record<'notJson' | 'notContract' | 'newerVersion' | 'language', string>,
  controllersWaiting: 'Paste or open your controllers to start.',
  receivedFrom: (tool: string) => `Controllers received from ${tool}`,
  readSummary: (language: string, controllers: number, types: number) =>
    `${language} · ${en$(controllers)} ${plural(controllers, 'controller', 'controllers')}, ${en$(types)} other ${plural(types, 'type', 'types')}`,
  withHttp: (count: number) => `${en$(count)} with HTTP of ${plural(count, 'its', 'their')} own`,
  noControllers: 'No controller found: their names end in Controller, or they carry the annotation or base class of their framework.',
  position: (line: number, column: number) => `Line ${en$(line)}, column ${en$(column)}`,
  readErrors: {
    empty: 'There is nothing to read.',
    noTypes: 'No class, interface or type is declared.',
    unterminatedString: 'A string is not closed.',
    unterminatedComment: 'A comment is not closed.',
    unknownLanguage: 'The language of the code is not recognized: choose it.',
  } satisfies Record<ReadErrorCode | 'unknownLanguage', string>,
  linksLabel: 'Downloads and links',
  downloadDesktop: 'Download for desktop',
  downloadFor: (platform: string) => `Download for ${platform}`,
  otherPlatforms: 'Other platforms',
  otherArchitecture: (architecture: string) => `${architecture} version`,
  downloadNote: 'Desktop version for Windows, macOS and Linux. It is not signed, so the first time your system will show a warning.',
  howToOpen: 'How to open it',
  howToOpenUrl: 'https://github.com/RaulEstevezA/Controller2API/blob/main/desktop/README_en.md#opening-it-the-first-time',
  sourceCode: 'Source code',
  allTools: 'All tools',
  license: 'MIT License',
  workspaceLabel: 'Workspace',
  pendingCount: (count: number) => `${en$(count)} ${plural(count, 'item', 'items')} to review`,
  hasError: 'Something cannot be read',
  workspaceParts: { controllers: 'Controllers', endpoints: 'Endpoints', project: 'Project' } satisfies Record<WorkspacePart, string>,
  emptyParts: {
    endpoints: 'Designing the endpoints of each controller is being built.',
    project: 'The files of the HTTP layer will be shown here.',
  } satisfies Record<Exclude<WorkspacePart, 'controllers'>, string>,
}

export type Messages = typeof en

const es: Messages = {
  languageLabel: 'Idioma',
  processedLocally: 'Procesado en local',
  tagline: 'Crea la API REST de los controladores que ya tiene un programa',
  introDescription:
    'Pega o abre tus controladores, escritos a mano o por CRUD2Controller. Controller2API propone un endpoint para cada operación, te deja elegir qué puede leer, crear, cambiar o borrar la API, y escribe la capa HTTP en el framework de tu lenguaje: rutas, errores, autenticación, pruebas y el contrato OpenAPI.',
  examplesLabel: 'Prueba un ejemplo',
  examples: { shop: 'Tienda online (Java)', library: 'Biblioteca (Python)', tasks: 'Tareas (NestJS)' },
  exampleDescriptions: {
    shop: 'Un controlador de CRUD2Controller con sus DTO y su contrato',
    library: 'Dos controladores de CRUD2Controller; una operación espera revisión',
    tasks: 'Un controlador NestJS escrito a mano que ya declara algunas rutas',
  },
  confirmReplace: 'El código del panel Controladores se sustituirá por el ejemplo. ¿Continuar?',
  codeLanguageLabel: 'Lenguaje del código',
  languageAuto: 'Detectar',
  languageNames: { python: 'Python', typescript: 'TypeScript', java: 'Java', csharp: 'C#', php: 'PHP' },
  openFile: 'Abrir',
  clear: 'Limpiar',
  dropFile: 'Suelta el archivo para abrirlo',
  fileTooLarge: (name: string) => `“${name}” supera los 5 MB.`,
  fileError: (name: string) => `“${name}” no se ha podido leer.`,
  inputSectionsLabel: 'Qué leer',
  inputSections: { code: 'Código', contract: 'Contrato' },
  codeInputLabel: 'Controladores que leer',
  codePlaceholder:
    'Pega aquí tus controladores, con los tipos que reciben y devuelven (Python, TypeScript, Java, C# o PHP), o suelta el archivo…',
  contractInputLabel: 'controller-contract de CRUD2Controller que leer',
  contractPlaceholder:
    'Opcional: si los controladores vienen de CRUD2Controller, pega o abre su controller-contract.json. Lo que dice de cada operación se toma como seguro; el código sigue dando lo que reciben y devuelven.',
  contractWaitCode: 'El contrato se lee cuando el código se puede leer.',
  contractWaiting: 'Opcional: sin él, lo que hace cada operación se lee del código.',
  contractSummary: (count: number) =>
    `${es$(count)} ${plural(count, 'operación del código asegurada', 'operaciones del código aseguradas')} por el contrato`,
  contractErrors: {
    notJson: 'No es JSON.',
    notContract: 'No es un controller-contract de CRUD2Controller.',
    newerVersion: 'Es de una versión más nueva de la que esta herramienta lee.',
    language: 'Es de un proyecto en otro lenguaje.',
  },
  controllersWaiting: 'Pega o abre tus controladores para empezar.',
  receivedFrom: (tool: string) => `Controladores recibidos de ${tool}`,
  readSummary: (language: string, controllers: number, types: number) =>
    `${language} · ${es$(controllers)} ${plural(controllers, 'controlador', 'controladores')}, ${es$(types)} ${plural(types, 'tipo más', 'tipos más')}`,
  withHttp: (count: number) => `${es$(count)} con HTTP propio`,
  noControllers: 'No hay controladores: su nombre termina en Controller, o llevan la anotación o la clase base de su framework.',
  position: (line: number, column: number) => `Línea ${es$(line)}, columna ${es$(column)}`,
  readErrors: {
    empty: 'No hay nada que leer.',
    noTypes: 'No se declara ninguna clase, interfaz ni tipo.',
    unterminatedString: 'Una cadena no está cerrada.',
    unterminatedComment: 'Un comentario no está cerrado.',
    unknownLanguage: 'No se reconoce el lenguaje del código: elígelo.',
  },
  linksLabel: 'Descargas y enlaces',
  downloadDesktop: 'Descargar para escritorio',
  downloadFor: (platform) => `Descargar para ${platform}`,
  otherPlatforms: 'Otras plataformas',
  otherArchitecture: (architecture) => `Versión ${architecture}`,
  downloadNote: 'Versión de escritorio para Windows, macOS y Linux. No está firmada, así que la primera vez el sistema mostrará un aviso.',
  howToOpen: 'Cómo abrirla',
  howToOpenUrl: 'https://github.com/RaulEstevezA/Controller2API/blob/main/desktop/README_es.md#abrirla-la-primera-vez',
  sourceCode: 'Código fuente',
  allTools: 'Todas las herramientas',
  license: 'Licencia MIT',
  workspaceLabel: 'Área de trabajo',
  pendingCount: (count: number) => `${es$(count)} ${plural(count, 'elemento', 'elementos')} para revisar`,
  hasError: 'Hay algo que no se puede leer',
  workspaceParts: { controllers: 'Controladores', endpoints: 'Endpoints', project: 'Proyecto' },
  emptyParts: {
    endpoints: 'El diseño de los endpoints de cada controlador está en construcción.',
    project: 'Aquí se mostrarán los archivos de la capa HTTP.',
  },
}

export const messages: Record<Language, Messages> = { en, es }
