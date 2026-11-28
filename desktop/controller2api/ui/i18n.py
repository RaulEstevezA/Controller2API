"""English and Spanish texts. Mirrors web/src/i18n/messages.ts for the texts both versions share. To add a text,
add it to both languages."""

from types import SimpleNamespace

from PySide6.QtCore import QLocale, QObject, QSettings, Signal

EN = SimpleNamespace(
    language_label="Language",
    processed_locally="Processed locally",
    tagline="Create the REST API of the controllers a program already has",
    intro_description=(
        "Paste or open your controllers, written by hand or by CRUD2Controller. Controller2API proposes an endpoint"
        " for each operation, lets you choose what the API may read, create, change or delete, and writes the HTTP"
        " layer in the framework of your language: routes, errors, authentication, tests and the OpenAPI contract."
    ),
    workspace_parts={"controllers": "Controllers", "endpoints": "Endpoints", "project": "Project"},
    empty_parts={
        "controllers": "Reading controllers is being built.",
        "endpoints": "The endpoints of each controller will be shown here.",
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
    workspace_parts={"controllers": "Controladores", "endpoints": "Endpoints", "project": "Proyecto"},
    empty_parts={
        "controllers": "La lectura de controladores está en construcción.",
        "endpoints": "Aquí se mostrarán los endpoints de cada controlador.",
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
