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
    workspace_parts={"controllers": "Controllers", "endpoints": "Endpoints", "project": "Project"},
    empty_parts={
        "endpoints": "Designing the endpoints of each controller is being built.",
        "project": "The files of the HTTP layer will be shown here.",
    },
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
    workspace_parts={"controllers": "Controladores", "endpoints": "Endpoints", "project": "Proyecto"},
    empty_parts={
        "endpoints": "El diseño de los endpoints de cada controlador está en construcción.",
        "project": "Aquí se mostrarán los archivos de la capa HTTP.",
    },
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
