/**
 * Interface texts in English and Spanish.
 *
 * `en` defines the shape of the texts; `es` must have exactly the same keys, which the `Messages` type
 * checks. To add a text, add it to both. Texts that depend on a value are functions.
 */

import type { WorkspacePart } from '../app/workspaceParts.ts'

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
    controllers: 'Reading controllers is being built.',
    endpoints: 'The endpoints of each controller will be shown here.',
    project: 'The files of the HTTP layer will be shown here.',
  } satisfies Record<WorkspacePart, string>,
}

export type Messages = typeof en

const es: Messages = {
  languageLabel: 'Idioma',
  processedLocally: 'Procesado en local',
  tagline: 'Crea la API REST de los controladores que ya tiene un programa',
  introDescription:
    'Pega o abre tus controladores, escritos a mano o por CRUD2Controller. Controller2API propone un endpoint para cada operación, te deja elegir qué puede leer, crear, cambiar o borrar la API, y escribe la capa HTTP en el framework de tu lenguaje: rutas, errores, autenticación, pruebas y el contrato OpenAPI.',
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
    controllers: 'La lectura de controladores está en construcción.',
    endpoints: 'Aquí se mostrarán los endpoints de cada controlador.',
    project: 'Aquí se mostrarán los archivos de la capa HTTP.',
  },
}

export const messages: Record<Language, Messages> = { en, es }
