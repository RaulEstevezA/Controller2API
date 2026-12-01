/**
 * Interface texts in English and Spanish.
 *
 * `en` defines the shape of the texts; `es` must have exactly the same keys, which the `Messages` type
 * checks. To add a text, add it to both. Texts that depend on a value are functions.
 */

import type { WorkspacePart } from '../app/workspaceParts.ts'
import type { Confidence } from '../core/analysis/confidence.ts'
import type { OperationKind, Reason } from '../core/analysis/operations.ts'
import type { ReadErrorCode } from '../core/code/reader.ts'
import type { AccessGroup, EndpointAccess } from '../core/design/design.ts'
import type { Problem } from '../core/design/validate.ts'
import type { AuthChoice, FrameworkId, ValidationChoice } from '../core/generate/settings.ts'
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
  status: {
    exact: 'Exact',
    probable: 'Likely',
    review: 'Review',
    conflict: 'Conflict',
    none: 'No match',
    manual: 'Edited',
  } satisfies Record<Confidence | 'manual', string>,
  kinds: {
    create: 'create',
    get: 'get by key',
    list: 'list',
    update: 'update',
    delete: 'delete',
    find: 'find by field',
    listByParent: 'list by parent',
    link: 'link',
    unlink: 'unlink',
    custom: 'action of its own',
  } satisfies Record<OperationKind, string>,
  reason: (reason: Reason): string => {
    switch (reason.code) {
      case 'framework':
        return `Inherited from ${reason.base}.`
      case 'verb':
        return `Its name starts with “${reason.verb}”.`
      case 'signature':
        return 'Its parameters and result fit.'
      case 'noTypes':
        return 'The code gives no types to check it: confirm it.'
      case 'signatureMismatch':
        return `Its result does not fit: one of ${reason.expected.join(', ')} was expected.`
      case 'field':
        return `Looks rows up by “${reason.field}”.`
      case 'missingField':
        return `The resource has no field “${reason.field}”.`
      case 'noVerb':
        return 'No verb recognized: it becomes an action of its own, to confirm.'
      case 'duplicate':
        return `Also gets by key: ${reason.others.join(', ')}. Choose one.`
      case 'contract':
        return "CRUD2Controller's controller-contract says so."
    }
  },
  undo: 'Undo',
  redo: 'Redo',
  undoShortcut: 'Undo (Ctrl/Cmd+Z)',
  redoShortcut: 'Redo (Ctrl/Cmd+Shift+Z)',
  reset: 'Reset',
  confirm: 'Confirm',
  endpointsWaiting: 'The proposed endpoints will appear here when the controllers can be read.',
  pendingSummary: (count: number) => `${en$(count)} ${plural(count, 'proposal', 'proposals')} to review`,
  errorsSummary: (count: number) =>
    `${en$(count)} ${plural(count, 'endpoint is', 'endpoints are')} left out: ${plural(count, 'it has an error', 'they have errors')}`,
  warningsSummary: (count: number) => `${en$(count)} ${plural(count, 'warning', 'warnings')}, security included`,
  confirmAccessOf: (controller: string) => `${controller}: what the API may do`,
  basePath: 'Path',
  basePathOf: (controller: string) => `Path of the routes of ${controller}`,
  declaredByController: 'declared in the controller',
  declared: 'Declared',
  exposed: 'Exposed',
  accessOf: (resource: string) => `What the API may do with ${resource}`,
  accessReview:
    'Review what the API may do with this data: nothing of it is exposed until you confirm it. Everything the controller offers is recommended; untick what clients must not do.',
  groups: { read: 'Read', create: 'Create', update: 'Change', delete: 'Delete' } satisfies Record<AccessGroup, string>,
  notRecommended: 'changed',
  accessConfirmed: 'Confirmed',
  reviewAgain: 'Review again',
  confirmAccess: 'Confirm',
  endpointsOf: (controller: string) => `Endpoints of ${controller}`,
  includeEndpoint: (name: string) => `Include the endpoint of “${name}”`,
  methodOf: (name: string) => `Verb of “${name}”`,
  pathOf: (name: string) => `Path of “${name}”`,
  kindOf: (name: string) => `What “${name}” does`,
  accessOfEndpoint: (name: string) => `Who may call “${name}”`,
  rolesOf: (name: string) => `Roles that may call “${name}”, separated by commas`,
  accesses: {
    default: 'Project setting',
    public: 'Anyone',
    authenticated: 'Authenticated',
    roles: 'Some roles',
  } satisfies Record<EndpointAccess, string>,
  problem: (problem: Problem): string => {
    const at = problem.endpoint ?? problem.controller
    const p = problem.params ?? {}
    switch (problem.code) {
      case 'duplicateRoute':
        return `${at}: ${p.route} is also the route of ${p.other}.`
      case 'unknownPathParameter':
        return `${at}: the path names {${p.name}}, which the method does not take.`
      case 'missingPathParameter':
        return `${at}: the path lacks {${p.name}}.`
      case 'invalidPath':
        return `${at}: “${p.path}” is not a path: it starts with / and has no spaces.`
      case 'bodyWithoutPayload':
        return `${at}: a ${p.method} with a body; many clients and proxies drop it.`
      case 'unusualVerb':
        return `${at}: the controller declares ${p.method}, which is unusual for a ${p.kind}.`
      case 'nothingExposed':
        return `${at}: confirmed, but none of its endpoints is exposed.`
      case 'ownership':
        return `${at}: security — whether the object of a request belongs to the caller depends on your business; the code leaves a TODO where to check it.`
      case 'publicWrite':
        return `${at}: security — anyone may call it, and it changes data.`
    }
  },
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
  projectEmpty: 'The HTTP layer appears here once the controllers are read.',
  nothingToWrite: 'Nothing to write yet: confirm the access of a resource in the Endpoints pane.',
  todoCount: (count: number) => `${en$(count)} ${plural(count, 'TODO', 'TODOs')} to complete`,
  copy: 'Copy',
  copied: 'Copied',
  downloadFile: 'Download file',
  downloadZip: (count: number) => `Download .zip (${en$(count)} ${plural(count, 'file', 'files')})`,
  settingsLabel: 'Settings of the HTTP layer',
  frameworkLabel: 'Framework',
  noLanguage: 'Read the controllers first',
  frameworks: {
    fastapi: 'FastAPI',
    djangoRest: 'Django REST framework',
    springBoot: 'Spring Boot',
    laravel: 'Laravel',
    symfony: 'Symfony',
    aspnetCore: 'ASP.NET Core',
    express: 'Express',
    nestjs: 'NestJS',
  } satisfies Record<FrameworkId, string>,
  hasAppLabel: (framework: string) => `Do you already have a ${framework} application?`,
  hasAppYes: 'Yes: only the HTTP layer',
  hasAppNo: 'No: also the minimal application',
  hasAppNotice: 'Only the files of the HTTP layer are written. HTTP-LAYER.md says what to add to your application.',
  noAppNotice: 'The minimal application of the framework is written too, to start it. Nothing of the controllers or of their services.',
  authLabel: 'Authentication',
  auths: { none: 'None', apiKey: 'API key', jwt: 'JWT with roles' } satisfies Record<AuthChoice, string>,
  validationLabel: 'Validation',
  validations: {
    http: 'HTTP only (recommended)',
    rules: 'HTTP and the rules of the DTO',
    none: 'None: the controller checks it all',
  } satisfies Record<ValidationChoice, string>,
  defaultAccessLabel: 'Who may call by default',
  mergeNotice: (files: string[]) =>
    `If your project already has ${[...new Set(files)].join(', ')}, do not replace ${files.length === 1 ? 'it' : 'them'}: add to yours what the downloaded ${files.length === 1 ? 'one brings' : 'ones bring'}. HTTP-LAYER.md lists them.`,
  noAuthNotice: 'Without authentication every endpoint is public: anyone may call them.',
  keyRolesNotice: 'An API key carries no roles: the endpoints for some roles take any valid key. Choose JWT to tell roles apart.',
  ownershipNotice: (count: number) =>
    `${en$(count)} ${plural(count, 'endpoint chooses', 'endpoints choose')} an object by a key in the path: whether it belongs to the caller depends on your business. The code says TODO(security) where to check it.`,
  notDoneNotice: 'Not done here: HTTPS, rate limiting, user management and issuing tokens. They depend on where the API runs.',
  verified: 'Verified: these settings build and pass their tests in Docker.',
  notVerified: 'Not verified yet: these settings have not passed the tests in Docker.',
  fileLabel: (path: string) => `Content of ${path}`,
  fileTreeLabel: 'Generated files',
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
  status: {
    exact: 'Exacta',
    probable: 'Probable',
    review: 'Revisar',
    conflict: 'Conflicto',
    none: 'Sin coincidencia',
    manual: 'Editada',
  },
  kinds: {
    create: 'crear',
    get: 'leer por clave',
    list: 'listar',
    update: 'cambiar',
    delete: 'borrar',
    find: 'buscar por campo',
    listByParent: 'listar por padre',
    link: 'enlazar',
    unlink: 'desenlazar',
    custom: 'acción propia',
  },
  reason: (reason: Reason): string => {
    switch (reason.code) {
      case 'framework':
        return `Heredada de ${reason.base}.`
      case 'verb':
        return `Su nombre empieza por «${reason.verb}».`
      case 'signature':
        return 'Sus parámetros y su resultado encajan.'
      case 'noTypes':
        return 'El código no da tipos para comprobarla: confírmala.'
      case 'signatureMismatch':
        return `Su resultado no encaja: se esperaba uno de ${reason.expected.join(', ')}.`
      case 'field':
        return `Busca filas por «${reason.field}».`
      case 'missingField':
        return `El recurso no tiene el campo «${reason.field}».`
      case 'noVerb':
        return 'No se reconoce ningún verbo: pasa a ser una acción propia, que hay que confirmar.'
      case 'duplicate':
        return `También lee por clave: ${reason.others.join(', ')}. Elige una.`
      case 'contract':
        return 'Lo dice el controller-contract de CRUD2Controller.'
    }
  },
  undo: 'Deshacer',
  redo: 'Rehacer',
  undoShortcut: 'Deshacer (Ctrl/Cmd+Z)',
  redoShortcut: 'Rehacer (Ctrl/Cmd+Shift+Z)',
  reset: 'Restablecer',
  confirm: 'Confirmar',
  endpointsWaiting: 'Los endpoints propuestos aparecerán aquí cuando los controladores se puedan leer.',
  pendingSummary: (count: number) => `${es$(count)} ${plural(count, 'propuesta', 'propuestas')} para revisar`,
  errorsSummary: (count: number) =>
    `${es$(count)} ${plural(count, 'endpoint queda fuera: tiene un error', 'endpoints quedan fuera: tienen errores')}`,
  warningsSummary: (count: number) => `${es$(count)} ${plural(count, 'aviso', 'avisos')}, también de seguridad`,
  confirmAccessOf: (controller: string) => `${controller}: qué puede hacer la API`,
  basePath: 'Ruta',
  basePathOf: (controller: string) => `Ruta de las rutas de ${controller}`,
  declaredByController: 'declarada en el controlador',
  declared: 'Declarada',
  exposed: 'Expuesto',
  accessOf: (resource: string) => `Qué puede hacer la API con ${resource}`,
  accessReview:
    'Revisa qué puede hacer la API con estos datos: no se expone nada hasta que lo confirmes. Se recomienda todo lo que ofrece el controlador; desmarca lo que los clientes no deban hacer.',
  groups: { read: 'Leer', create: 'Crear', update: 'Cambiar', delete: 'Borrar' },
  notRecommended: 'cambiado',
  accessConfirmed: 'Confirmado',
  reviewAgain: 'Revisar de nuevo',
  confirmAccess: 'Confirmar',
  endpointsOf: (controller: string) => `Endpoints de ${controller}`,
  includeEndpoint: (name: string) => `Incluir el endpoint de «${name}»`,
  methodOf: (name: string) => `Verbo de «${name}»`,
  pathOf: (name: string) => `Ruta de «${name}»`,
  kindOf: (name: string) => `Qué hace «${name}»`,
  accessOfEndpoint: (name: string) => `Quién puede llamar a «${name}»`,
  rolesOf: (name: string) => `Roles que pueden llamar a «${name}», separados por comas`,
  accesses: {
    default: 'Ajuste del proyecto',
    public: 'Cualquiera',
    authenticated: 'Autenticado',
    roles: 'Algunos roles',
  },
  problem: (problem: Problem): string => {
    const at = problem.endpoint ?? problem.controller
    const p = problem.params ?? {}
    switch (problem.code) {
      case 'duplicateRoute':
        return `${at}: ${p.route} es también la ruta de ${p.other}.`
      case 'unknownPathParameter':
        return `${at}: la ruta nombra {${p.name}}, que el método no recibe.`
      case 'missingPathParameter':
        return `${at}: a la ruta le falta {${p.name}}.`
      case 'invalidPath':
        return `${at}: «${p.path}» no es una ruta: empieza por / y no lleva espacios.`
      case 'bodyWithoutPayload':
        return `${at}: un ${p.method} con cuerpo; muchos clientes y proxies lo descartan.`
      case 'unusualVerb':
        return `${at}: el controlador declara ${p.method}, poco habitual para «${p.kind}».`
      case 'nothingExposed':
        return `${at}: confirmado, pero no expone ningún endpoint.`
      case 'ownership':
        return `${at}: seguridad — si el objeto de una petición es de quien llama depende de tu negocio; el código deja un TODO donde comprobarlo.`
      case 'publicWrite':
        return `${at}: seguridad — cualquiera puede llamarlo, y cambia datos.`
    }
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
  projectEmpty: 'La capa HTTP aparece aquí cuando se leen los controladores.',
  nothingToWrite: 'Aún no hay nada que escribir: confirma el acceso de un recurso en el panel Endpoints.',
  todoCount: (count) => `${es$(count)} ${plural(count, 'TODO', 'TODO')} por completar`,
  copy: 'Copiar',
  copied: 'Copiado',
  downloadFile: 'Descargar archivo',
  downloadZip: (count) => `Descargar .zip (${es$(count)} ${plural(count, 'archivo', 'archivos')})`,
  settingsLabel: 'Ajustes de la capa HTTP',
  frameworkLabel: 'Framework',
  noLanguage: 'Lee antes los controladores',
  frameworks: {
    fastapi: 'FastAPI',
    djangoRest: 'Django REST framework',
    springBoot: 'Spring Boot',
    laravel: 'Laravel',
    symfony: 'Symfony',
    aspnetCore: 'ASP.NET Core',
    express: 'Express',
    nestjs: 'NestJS',
  },
  hasAppLabel: (framework) => `¿Ya tienes una aplicación ${framework}?`,
  hasAppYes: 'Sí: solo la capa HTTP',
  hasAppNo: 'No: también la aplicación mínima',
  hasAppNotice: 'Solo se escriben los archivos de la capa HTTP. HTTP-LAYER.md dice qué añadir a tu aplicación.',
  noAppNotice: 'También se escribe la aplicación mínima del framework, para arrancarla. Nada de los controladores ni de sus servicios.',
  authLabel: 'Autenticación',
  auths: { none: 'Ninguna', apiKey: 'Clave de API', jwt: 'JWT con roles' },
  validationLabel: 'Validación',
  validations: {
    http: 'Solo HTTP (recomendada)',
    rules: 'HTTP y reglas del DTO',
    none: 'Ninguna: todo lo valida el controlador',
  },
  defaultAccessLabel: 'Quién llama por defecto',
  mergeNotice: (files) =>
    `Si tu proyecto ya tiene ${[...new Set(files)].join(', ')}, no ${files.length === 1 ? 'lo sustituyas' : 'los sustituyas'}: añade a los tuyos lo que ${files.length === 1 ? 'trae el descargado' : 'traen los descargados'}. HTTP-LAYER.md los enumera.`,
  noAuthNotice: 'Sin autenticación todos los endpoints son públicos: cualquiera puede llamarlos.',
  keyRolesNotice:
    'Una clave de API no lleva roles: los endpoints para algunos roles aceptan cualquier clave válida. Elige JWT para distinguir roles.',
  ownershipNotice: (count) =>
    `${es$(count)} ${plural(count, 'endpoint elige', 'endpoints eligen')} un objeto por una clave de la ruta: si es de quien llama depende de tu negocio. El código marca con TODO(security) dónde comprobarlo.`,
  notDoneNotice:
    'Aquí no se hace: HTTPS, límite de peticiones, gestión de usuarios ni emisión de tokens. Dependen de dónde se despliegue la API.',
  verified: 'Verificado: con estos ajustes compila y pasa sus pruebas en Docker.',
  notVerified: 'Aún sin verificar: estos ajustes no han pasado las pruebas en Docker.',
  fileLabel: (path) => `Contenido de ${path}`,
  fileTreeLabel: 'Archivos generados',
}

export const messages: Record<Language, Messages> = { en, es }
