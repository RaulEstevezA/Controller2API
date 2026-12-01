"""English and Spanish texts. Mirrors web/src/i18n/messages.ts for the texts both versions share. To add a text,
add it to both languages."""

from types import SimpleNamespace

from PySide6.QtCore import QLocale, QObject, QSettings, Signal


def _en_number(value: int) -> str:
    return f"{value:,}"


def _es_number(value: int) -> str:
    # Spanish groups thousands only from five digits on: 1234, 12.345
    return f"{value:,}".replace(",", ".") if abs(value) >= 10000 else str(value)


def _plural(count: int, one: str, many: str) -> str:
    return one if count == 1 else many


def _reason_en(reason: dict) -> str:
    code = reason["code"]
    if code == "framework":
        return f"Inherited from {reason['base']}."
    if code == "verb":
        return f"Its name starts with “{reason['verb']}”."
    if code == "signature":
        return "Its parameters and result fit."
    if code == "noTypes":
        return "The code gives no types to check it: confirm it."
    if code == "signatureMismatch":
        return f"Its result does not fit: one of {', '.join(reason['expected'])} was expected."
    if code == "field":
        return f"Looks rows up by “{reason['field']}”."
    if code == "missingField":
        return f"The resource has no field “{reason['field']}”."
    if code == "noVerb":
        return "No verb recognized: it becomes an action of its own, to confirm."
    if code == "duplicate":
        return f"Also gets by key: {', '.join(reason['others'])}. Choose one."
    return "CRUD2Controller's controller-contract says so."


def _reason_es(reason: dict) -> str:
    code = reason["code"]
    if code == "framework":
        return f"Heredada de {reason['base']}."
    if code == "verb":
        return f"Su nombre empieza por «{reason['verb']}»."
    if code == "signature":
        return "Sus parámetros y su resultado encajan."
    if code == "noTypes":
        return "El código no da tipos para comprobarla: confírmala."
    if code == "signatureMismatch":
        return f"Su resultado no encaja: se esperaba uno de {', '.join(reason['expected'])}."
    if code == "field":
        return f"Busca filas por «{reason['field']}»."
    if code == "missingField":
        return f"El recurso no tiene el campo «{reason['field']}»."
    if code == "noVerb":
        return "No se reconoce ningún verbo: pasa a ser una acción propia, que hay que confirmar."
    if code == "duplicate":
        return f"También lee por clave: {', '.join(reason['others'])}. Elige una."
    return "Lo dice el controller-contract de CRUD2Controller."


def _problem_en(problem: dict) -> str:
    at = problem.get("endpoint") or problem["controller"]
    p = problem.get("params", {})
    return {
        "duplicateRoute": lambda: f"{at}: {p.get('route')} is also the route of {p.get('other')}.",
        "unknownPathParameter": lambda: f"{at}: the path names {{{p.get('name')}}}, which the method does not take.",
        "missingPathParameter": lambda: f"{at}: the path lacks {{{p.get('name')}}}.",
        "invalidPath": lambda: f"{at}: “{p.get('path')}” is not a path: it starts with / and has no spaces.",
        "bodyWithoutPayload": lambda: f"{at}: a {p.get('method')} with a body; many clients and proxies drop it.",
        "unusualVerb": lambda: (
            f"{at}: the controller declares {p.get('method')}, which is unusual for a {p.get('kind')}."
        ),
        "nothingExposed": lambda: f"{at}: confirmed, but none of its endpoints is exposed.",
        "ownership": lambda: (
            f"{at}: security — whether the object of a request belongs to the caller depends on your business;"
            " the code leaves a TODO where to check it."
        ),
        "publicWrite": lambda: f"{at}: security — anyone may call it, and it changes data.",
    }[problem["code"]]()


def _problem_es(problem: dict) -> str:
    at = problem.get("endpoint") or problem["controller"]
    p = problem.get("params", {})
    return {
        "duplicateRoute": lambda: f"{at}: {p.get('route')} es también la ruta de {p.get('other')}.",
        "unknownPathParameter": lambda: f"{at}: la ruta nombra {{{p.get('name')}}}, que el método no recibe.",
        "missingPathParameter": lambda: f"{at}: a la ruta le falta {{{p.get('name')}}}.",
        "invalidPath": lambda: f"{at}: «{p.get('path')}» no es una ruta: empieza por / y no lleva espacios.",
        "bodyWithoutPayload": lambda: f"{at}: un {p.get('method')} con cuerpo; muchos clientes y proxies lo descartan.",
        "unusualVerb": lambda: f"{at}: el controlador declara {p.get('method')}, poco habitual para «{p.get('kind')}».",
        "nothingExposed": lambda: f"{at}: confirmado, pero no expone ningún endpoint.",
        "ownership": lambda: (
            f"{at}: seguridad — si el objeto de una petición es de quien llama depende de tu negocio; el código deja"
            " un TODO donde comprobarlo."
        ),
        "publicWrite": lambda: f"{at}: seguridad — cualquiera puede llamarlo, y cambia datos.",
    }[problem["code"]]()


LANGUAGE_NAMES = {"python": "Python", "typescript": "TypeScript", "java": "Java", "csharp": "C#", "php": "PHP"}

EN = SimpleNamespace(
    language_label="Language",
    processed_locally="Processed locally",
    tagline="Create the REST API of the controllers a program already has",
    intro_description=(
        "Paste or open your controllers, written by hand or by CRUD2Controller. Controller2API proposes an endpoint"
        " for each operation, lets you choose what the API may read, create, change or delete, and writes the HTTP"
        " layer in the framework of your language: routes, errors, authentication, tests and the OpenAPI contract."
    ),
    examples_label="Try an example",
    examples={"shop": "Online shop (Java)", "library": "Library (Python)", "tasks": "Tasks (NestJS)"},
    example_descriptions={
        "shop": "A controller of CRUD2Controller with its DTOs and its contract",
        "library": "Two controllers of CRUD2Controller; one operation waits for review",
        "tasks": "A hand-written NestJS controller that already declares some routes",
    },
    confirm_replace="The code in the Controllers pane will be replaced by the example. Continue?",
    code_language_label="Language of the code",
    language_auto="Detect",
    language_names=LANGUAGE_NAMES,
    open_file="Open",
    clear="Clear",
    open_dialog="Open code",
    code_files="Code",
    all_files="All files",
    file_too_large=lambda name: f"“{name}” is larger than 5 MB.",
    file_error=lambda name: f"“{name}” could not be read.",
    input_sections_label="What to read",
    input_sections={"code": "Code", "contract": "Contract"},
    code_input_label="Controllers to read",
    code_placeholder=(
        "Paste your controllers here, with the types they take and return (Python, TypeScript, Java, C# or PHP),"
        " or drop the file…"
    ),
    contract_input_label="CRUD2Controller's controller-contract to read",
    contract_placeholder=(
        "Optional: when the controllers come from CRUD2Controller, paste or open its controller-contract.json. What it"
        " says of each operation is taken as sure; the code still gives what they take and return."
    ),
    contract_wait_code="The contract is read once the code can be read.",
    contract_waiting="Optional: without it, what each operation does is read from the code.",
    contract_summary=lambda count: (
        f"{_en_number(count)} {_plural(count, 'operation', 'operations')} of the code made sure by the contract"
    ),
    contract_errors={
        "notJson": "It is not JSON.",
        "notContract": "It is not a controller-contract of CRUD2Controller.",
        "newerVersion": "It is of a newer version than this tool reads.",
        "language": "It is of a project in another language.",
    },
    controllers_waiting="Paste or open your controllers to start.",
    received_from=lambda tool: f"Controllers received from {tool}",
    read_summary=lambda language, controllers, types: (
        f"{language} · {_en_number(controllers)} {_plural(controllers, 'controller', 'controllers')},"
        f" {_en_number(types)} other {_plural(types, 'type', 'types')}"
    ),
    with_http=lambda count: f"{_en_number(count)} with HTTP of {_plural(count, 'its', 'their')} own",
    no_controllers=(
        "No controller found: their names end in Controller, or they carry the annotation or base class of their"
        " framework."
    ),
    position=lambda line, column: f"Line {_en_number(line)}, column {_en_number(column)}",
    read_errors={
        "empty": "There is nothing to read.",
        "noTypes": "No class, interface or type is declared.",
        "unterminatedString": "A string is not closed.",
        "unterminatedComment": "A comment is not closed.",
        "unknownLanguage": "The language of the code is not recognized: choose it.",
    },
    status={
        "exact": "Exact",
        "probable": "Likely",
        "review": "Review",
        "conflict": "Conflict",
        "none": "No match",
        "manual": "Edited",
    },
    kinds={
        "create": "create",
        "get": "get by key",
        "list": "list",
        "update": "update",
        "delete": "delete",
        "find": "find by field",
        "listByParent": "list by parent",
        "link": "link",
        "unlink": "unlink",
        "custom": "action of its own",
    },
    reason=_reason_en,
    undo="Undo",
    redo="Redo",
    undo_shortcut="Undo (Ctrl/Cmd+Z)",
    redo_shortcut="Redo (Ctrl/Cmd+Shift+Z)",
    reset="Reset",
    confirm="Confirm",
    endpoints_waiting="The proposed endpoints will appear here when the controllers can be read.",
    pending_summary=lambda count: f"{_en_number(count)} {_plural(count, 'proposal', 'proposals')} to review",
    errors_summary=lambda count: (
        f"{_en_number(count)} {_plural(count, 'endpoint is', 'endpoints are')} left out:"
        f" {_plural(count, 'it has an error', 'they have errors')}"
    ),
    warnings_summary=lambda count: f"{_en_number(count)} {_plural(count, 'warning', 'warnings')}, security included",
    confirm_access_of=lambda controller: f"{controller}: what the API may do",
    base_path="Path",
    base_path_of=lambda controller: f"Path of the routes of {controller}",
    declared_by_controller="declared in the controller",
    declared="Declared",
    exposed="Exposed",
    access_of=lambda resource: f"What the API may do with {resource}",
    access_review=(
        "Review what the API may do with this data: nothing of it is exposed until you confirm it. Everything the"
        " controller offers is recommended; untick what clients must not do."
    ),
    groups={"read": "Read", "create": "Create", "update": "Change", "delete": "Delete"},
    access_confirmed="Confirmed",
    review_again="Review again",
    confirm_access="Confirm",
    include_endpoint=lambda name: f"Include the endpoint of “{name}”",
    method_of=lambda name: f"Verb of “{name}”",
    path_of=lambda name: f"Path of “{name}”",
    kind_of=lambda name: f"What “{name}” does",
    access_of_endpoint=lambda name: f"Who may call “{name}”",
    roles_of=lambda name: f"Roles that may call “{name}”, separated by commas",
    accesses={
        "default": "Project setting",
        "public": "Anyone",
        "authenticated": "Authenticated",
        "roles": "Some roles",
    },
    problem=_problem_en,
    workspace_parts={"controllers": "Controllers", "endpoints": "Endpoints", "project": "Project"},
    project_empty="The HTTP layer appears here once the controllers are read.",
    nothing_to_write="Nothing to write yet: confirm the access of a resource in the Endpoints pane.",
    todo_count=lambda count: f"{_en_number(count)} {_plural(count, 'TODO', 'TODOs')} to complete",
    copy="Copy",
    copied="Copied",
    save_file="Save file",
    save_zip=lambda count: f"Save .zip ({_en_number(count)} {_plural(count, 'file', 'files')})",
    saved=lambda name: f"Saved as “{name}”.",
    settings_label="Settings of the HTTP layer",
    framework_label="Framework",
    no_language="Read the controllers first",
    frameworks={
        "fastapi": "FastAPI",
        "djangoRest": "Django REST framework",
        "springBoot": "Spring Boot",
        "laravel": "Laravel",
        "symfony": "Symfony",
        "aspnetCore": "ASP.NET Core",
        "express": "Express",
        "nestjs": "NestJS",
    },
    has_app_label=lambda framework: f"Do you already have a {framework} application?",
    has_app_yes="Yes: only the HTTP layer",
    has_app_no="No: also the minimal application",
    has_app_notice="Only the files of the HTTP layer are written. HTTP-LAYER.md says what to add to your application.",
    no_app_notice=(
        "The minimal application of the framework is written too, to start it. Nothing of the controllers or of their"
        " services."
    ),
    auth_label="Authentication",
    auths={"none": "None", "apiKey": "API key", "jwt": "JWT with roles"},
    validation_label="Validation",
    validations={
        "http": "HTTP only (recommended)",
        "rules": "HTTP and the rules of the DTO",
        "none": "None: the controller checks it all",
    },
    default_access_label="Who may call by default",
    merge_notice=lambda files: (
        f"If your project already has {', '.join(dict.fromkeys(files))}, do not replace {'it' if len(files) == 1 else 'them'}:"
        f" add to yours what the downloaded {'one brings' if len(files) == 1 else 'ones bring'}. HTTP-LAYER.md lists them."
    ),
    no_auth_notice="Without authentication every endpoint is public: anyone may call them.",
    key_roles_notice=(
        "An API key carries no roles: the endpoints for some roles take any valid key. Choose JWT to tell roles apart."
    ),
    ownership_notice=lambda count: (
        f"{_en_number(count)} {_plural(count, 'endpoint chooses', 'endpoints choose')} an object by a key in the path:"
        " whether it belongs to the caller depends on your business. The code says TODO(security) where to check it."
    ),
    not_done_notice=(
        "Not done here: HTTPS, rate limiting, user management and issuing tokens. They depend on where the API runs."
    ),
    verified="Verified: these settings build and pass their tests in Docker.",
    not_verified="Not verified yet: these settings have not passed the tests in Docker.",
    file_label=lambda path: f"Content of {path}",
    file_tree_label="Generated files",
    developed_by="Developed by",
)

ES = SimpleNamespace(
    language_label="Idioma",
    processed_locally="Procesado en local",
    tagline="Crea la API REST de los controladores que ya tiene un programa",
    intro_description=(
        "Pega o abre tus controladores, escritos a mano o por CRUD2Controller. Controller2API propone un endpoint"
        " para cada operación, te deja elegir qué puede leer, crear, cambiar o borrar la API, y escribe la capa HTTP"
        " en el framework de tu lenguaje: rutas, errores, autenticación, pruebas y el contrato OpenAPI."
    ),
    examples_label="Prueba un ejemplo",
    examples={"shop": "Tienda online (Java)", "library": "Biblioteca (Python)", "tasks": "Tareas (NestJS)"},
    example_descriptions={
        "shop": "Un controlador de CRUD2Controller con sus DTO y su contrato",
        "library": "Dos controladores de CRUD2Controller; una operación espera revisión",
        "tasks": "Un controlador NestJS escrito a mano que ya declara algunas rutas",
    },
    confirm_replace="El código del panel Controladores se sustituirá por el ejemplo. ¿Continuar?",
    code_language_label="Lenguaje del código",
    language_auto="Detectar",
    language_names=LANGUAGE_NAMES,
    open_file="Abrir",
    clear="Limpiar",
    open_dialog="Abrir código",
    code_files="Código",
    all_files="Todos los archivos",
    file_too_large=lambda name: f"“{name}” supera los 5 MB.",
    file_error=lambda name: f"“{name}” no se ha podido leer.",
    input_sections_label="Qué leer",
    input_sections={"code": "Código", "contract": "Contrato"},
    code_input_label="Controladores que leer",
    code_placeholder=(
        "Pega aquí tus controladores, con los tipos que reciben y devuelven (Python, TypeScript, Java, C# o PHP),"
        " o suelta el archivo…"
    ),
    contract_input_label="controller-contract de CRUD2Controller que leer",
    contract_placeholder=(
        "Opcional: si los controladores vienen de CRUD2Controller, pega o abre su controller-contract.json. Lo que"
        " dice de cada operación se toma como seguro; el código sigue dando lo que reciben y devuelven."
    ),
    contract_wait_code="El contrato se lee cuando el código se puede leer.",
    contract_waiting="Opcional: sin él, lo que hace cada operación se lee del código.",
    contract_summary=lambda count: (
        f"{_es_number(count)} {_plural(count, 'operación del código asegurada', 'operaciones del código aseguradas')}"
        " por el contrato"
    ),
    contract_errors={
        "notJson": "No es JSON.",
        "notContract": "No es un controller-contract de CRUD2Controller.",
        "newerVersion": "Es de una versión más nueva de la que esta herramienta lee.",
        "language": "Es de un proyecto en otro lenguaje.",
    },
    controllers_waiting="Pega o abre tus controladores para empezar.",
    received_from=lambda tool: f"Controladores recibidos de {tool}",
    read_summary=lambda language, controllers, types: (
        f"{language} · {_es_number(controllers)} {_plural(controllers, 'controlador', 'controladores')},"
        f" {_es_number(types)} {_plural(types, 'tipo más', 'tipos más')}"
    ),
    with_http=lambda count: f"{_es_number(count)} con HTTP propio",
    no_controllers=(
        "No hay controladores: su nombre termina en Controller, o llevan la anotación o la clase base de su framework."
    ),
    position=lambda line, column: f"Línea {_es_number(line)}, columna {_es_number(column)}",
    read_errors={
        "empty": "No hay nada que leer.",
        "noTypes": "No se declara ninguna clase, interfaz ni tipo.",
        "unterminatedString": "Una cadena no está cerrada.",
        "unterminatedComment": "Un comentario no está cerrado.",
        "unknownLanguage": "No se reconoce el lenguaje del código: elígelo.",
    },
    status={
        "exact": "Exacta",
        "probable": "Probable",
        "review": "Revisar",
        "conflict": "Conflicto",
        "none": "Sin coincidencia",
        "manual": "Editada",
    },
    kinds={
        "create": "crear",
        "get": "leer por clave",
        "list": "listar",
        "update": "cambiar",
        "delete": "borrar",
        "find": "buscar por campo",
        "listByParent": "listar por padre",
        "link": "enlazar",
        "unlink": "desenlazar",
        "custom": "acción propia",
    },
    reason=_reason_es,
    undo="Deshacer",
    redo="Rehacer",
    undo_shortcut="Deshacer (Ctrl/Cmd+Z)",
    redo_shortcut="Rehacer (Ctrl/Cmd+Shift+Z)",
    reset="Restablecer",
    confirm="Confirmar",
    endpoints_waiting="Los endpoints propuestos aparecerán aquí cuando los controladores se puedan leer.",
    pending_summary=lambda count: f"{_es_number(count)} {_plural(count, 'propuesta', 'propuestas')} para revisar",
    errors_summary=lambda count: (
        f"{_es_number(count)}"
        f" {_plural(count, 'endpoint queda fuera: tiene un error', 'endpoints quedan fuera: tienen errores')}"
    ),
    warnings_summary=lambda count: f"{_es_number(count)} {_plural(count, 'aviso', 'avisos')}, también de seguridad",
    confirm_access_of=lambda controller: f"{controller}: qué puede hacer la API",
    base_path="Ruta",
    base_path_of=lambda controller: f"Ruta de las rutas de {controller}",
    declared_by_controller="declarada en el controlador",
    declared="Declarada",
    exposed="Expuesto",
    access_of=lambda resource: f"Qué puede hacer la API con {resource}",
    access_review=(
        "Revisa qué puede hacer la API con estos datos: no se expone nada hasta que lo confirmes. Se recomienda todo lo"
        " que ofrece el controlador; desmarca lo que los clientes no deban hacer."
    ),
    groups={"read": "Leer", "create": "Crear", "update": "Cambiar", "delete": "Borrar"},
    access_confirmed="Confirmado",
    review_again="Revisar de nuevo",
    confirm_access="Confirmar",
    include_endpoint=lambda name: f"Incluir el endpoint de «{name}»",
    method_of=lambda name: f"Verbo de «{name}»",
    path_of=lambda name: f"Ruta de «{name}»",
    kind_of=lambda name: f"Qué hace «{name}»",
    access_of_endpoint=lambda name: f"Quién puede llamar a «{name}»",
    roles_of=lambda name: f"Roles que pueden llamar a «{name}», separados por comas",
    accesses={
        "default": "Ajuste del proyecto",
        "public": "Cualquiera",
        "authenticated": "Autenticado",
        "roles": "Algunos roles",
    },
    problem=_problem_es,
    workspace_parts={"controllers": "Controladores", "endpoints": "Endpoints", "project": "Proyecto"},
    project_empty="La capa HTTP aparece aquí cuando se leen los controladores.",
    nothing_to_write="Aún no hay nada que escribir: confirma el acceso de un recurso en el panel Endpoints.",
    todo_count=lambda count: f"{_es_number(count)} {_plural(count, 'TODO', 'TODO')} por completar",
    copy="Copiar",
    copied="Copiado",
    save_file="Guardar archivo",
    save_zip=lambda count: f"Guardar .zip ({_es_number(count)} {_plural(count, 'archivo', 'archivos')})",
    saved=lambda name: f"Guardado como «{name}».",
    settings_label="Ajustes de la capa HTTP",
    framework_label="Framework",
    no_language="Lee antes los controladores",
    frameworks={
        "fastapi": "FastAPI",
        "djangoRest": "Django REST framework",
        "springBoot": "Spring Boot",
        "laravel": "Laravel",
        "symfony": "Symfony",
        "aspnetCore": "ASP.NET Core",
        "express": "Express",
        "nestjs": "NestJS",
    },
    has_app_label=lambda framework: f"¿Ya tienes una aplicación {framework}?",
    has_app_yes="Sí: solo la capa HTTP",
    has_app_no="No: también la aplicación mínima",
    has_app_notice="Solo se escriben los archivos de la capa HTTP. HTTP-LAYER.md dice qué añadir a tu aplicación.",
    no_app_notice=(
        "También se escribe la aplicación mínima del framework, para arrancarla. Nada de los controladores ni de sus"
        " servicios."
    ),
    auth_label="Autenticación",
    auths={"none": "Ninguna", "apiKey": "Clave de API", "jwt": "JWT con roles"},
    validation_label="Validación",
    validations={
        "http": "Solo HTTP (recomendada)",
        "rules": "HTTP y reglas del DTO",
        "none": "Ninguna: todo lo valida el controlador",
    },
    default_access_label="Quién llama por defecto",
    merge_notice=lambda files: (
        f"Si tu proyecto ya tiene {', '.join(dict.fromkeys(files))}, no {'lo sustituyas' if len(files) == 1 else 'los sustituyas'}:"
        f" añade a los tuyos lo que {'trae el descargado' if len(files) == 1 else 'traen los descargados'}. HTTP-LAYER.md los enumera."
    ),
    no_auth_notice="Sin autenticación todos los endpoints son públicos: cualquiera puede llamarlos.",
    key_roles_notice=(
        "Una clave de API no lleva roles: los endpoints para algunos roles aceptan cualquier clave válida. Elige JWT"
        " para distinguir roles."
    ),
    ownership_notice=lambda count: (
        f"{_es_number(count)} {_plural(count, 'endpoint elige', 'endpoints eligen')} un objeto por una clave de la"
        " ruta: si es de quien llama depende de tu negocio. El código marca con TODO(security) dónde comprobarlo."
    ),
    not_done_notice=(
        "Aquí no se hace: HTTPS, límite de peticiones, gestión de usuarios ni emisión de tokens. Dependen de dónde se"
        " despliegue la API."
    ),
    verified="Verificado: con estos ajustes compila y pasa sus pruebas en Docker.",
    not_verified="Aún sin verificar: estos ajustes no han pasado las pruebas en Docker.",
    file_label=lambda path: f"Contenido de {path}",
    file_tree_label="Archivos generados",
    developed_by="Desarrollado por",
)

MESSAGES = {"en": EN, "es": ES}


class I18n(QObject):
    """The current language, remembered in the settings. Widgets listen to `changed` to update their texts."""

    changed = Signal()

    def __init__(self, settings: QSettings):
        super().__init__()
        self._settings = settings
        stored = settings.value("language")
        if stored not in MESSAGES:
            stored = "es" if QLocale.system().name().startswith("es") else "en"
        self.language: str = stored

    @property
    def t(self) -> SimpleNamespace:
        return MESSAGES[self.language]

    def set_language(self, language: str) -> None:
        if language == self.language:
            return
        self.language = language
        self._settings.setValue("language", language)
        self.changed.emit()
