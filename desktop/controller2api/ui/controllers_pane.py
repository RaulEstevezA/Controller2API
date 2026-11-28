"""Controllers pane: where the user pastes, opens or drops the controllers to read, with the types they take and
return, and chooses their language or lets it be detected. A second section takes CRUD2Controller's
controller-contract. Its footer says what was read, or where and why it could not be. Mirrors
web/src/components/controllers/ControllersPane.tsx.

Read on this computer and never sent anywhere (personal_web_style patterns/data-input.md and patterns/validation.md).
"""

from pathlib import Path

from PySide6.QtCore import QTimer, Signal
from PySide6.QtWidgets import QFileDialog, QLabel, QPushButton, QTabBar

from ..controller_input import language_of_name
from ..core.analysis.http import has_http
from ..core.importers.code.registry import LANGUAGES
from .code_view import CodeView
from .i18n import I18n
from .pane import Pane
from .session import Session
from .widgets import combo, set_role

# Larger files are refused before reading, so a file dropped by mistake does not freeze the window
MAX_FILE_BYTES = 5 * 1024 * 1024

# The sections of the pane: the code, and the optional contract of CRUD2Controller
SECTIONS = ("code", "contract")

# What Open offers to read
CODE_PATTERNS = "*.py *.pyi *.ts *.mts *.cts *.java *.cs *.php *.json *.txt"


class InputEditor(CodeView):
    """Editor that opens the files dropped on it instead of inserting their path."""

    files_dropped = Signal(list)

    def dragEnterEvent(self, event) -> None:  # noqa: N802 (Qt's name)
        if event.mimeData().hasUrls():
            event.acceptProposedAction()
        else:
            super().dragEnterEvent(event)

    def dragMoveEvent(self, event) -> None:  # noqa: N802 (Qt's name)
        if event.mimeData().hasUrls():
            event.acceptProposedAction()
        else:
            super().dragMoveEvent(event)

    def dropEvent(self, event) -> None:  # noqa: N802 (Qt's name)
        paths = [url.toLocalFile() for url in event.mimeData().urls() if url.isLocalFile()]
        if paths:
            event.acceptProposedAction()
            self.files_dropped.emit(paths)
        else:
            super().dropEvent(event)


class ControllersPane(Pane):
    def __init__(self, i18n: I18n, session: Session):
        super().__init__()
        self._i18n = i18n
        self._session = session
        self._section = "code"
        self._file_error: str | None = None
        self._updating = False

        self.language = combo([])
        self.language.activated.connect(self._choose_language)
        self.open_button = QPushButton()
        self.open_button.clicked.connect(self.choose_files)
        self.clear_button = QPushButton()
        self.clear_button.clicked.connect(self._clear)
        for widget in (self.language, self.open_button, self.clear_button):
            self.header.addWidget(widget)

        self.section_tabs = QTabBar()
        for _section in SECTIONS:
            self.section_tabs.addTab("")
        self.section_tabs.setExpanding(True)
        self.section_tabs.currentChanged.connect(self._select_section)
        self.body.addWidget(self.section_tabs)

        self.editor = InputEditor("text")
        self._highlighting = "text"
        self.editor.files_dropped.connect(self.open_paths)
        self.editor.textChanged.connect(self._typed)
        self.body.addWidget(self.editor, 1)

        self.status = QLabel()
        self.status.setWordWrap(True)
        self.footer.addWidget(self.status, 1)

        # Reading waits until typing pauses, so typing in a large text stays fluid
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(250)
        self._timer.timeout.connect(self._commit_text)

        i18n.changed.connect(self.refresh)
        session.input_changed.connect(self.refresh)
        self.refresh()

    # The section shown

    def _text(self) -> str:
        state = self._session.input
        return state["text"] if self._section == "code" else state.get("contract") or ""

    def _set_text(self, text: str) -> None:
        key = "text" if self._section == "code" else "contract"
        self._session.set_input({**self._session.input, key: text})

    def _select_section(self, index: int) -> None:
        self._commit_text()
        self._section = SECTIONS[index]
        self._file_error = None
        self.refresh()

    # Actions

    def _choose_language(self, index: int) -> None:
        self._session.set_input({**self._session.input, "language": self.language.itemData(index)})

    def choose_files(self) -> None:
        t = self._i18n.t
        path, _ = QFileDialog.getOpenFileName(
            self, t.open_dialog, "", f"{t.code_files} ({CODE_PATTERNS});;{t.all_files} (*)"
        )
        if path:
            self.open_paths([path])

    def open_paths(self, paths: list[str]) -> None:
        """Read on this computer: the file is never sent anywhere. A contract goes to its own section."""
        t = self._i18n.t
        file = Path(paths[0])
        try:
            if file.stat().st_size > MAX_FILE_BYTES:
                self._show_file_error(t.file_too_large(file.name))
                return
            text = file.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError):
            self._show_file_error(t.file_error(file.name))
            return
        self._file_error = None
        state = self._session.input
        if file.suffix == ".json":
            self.section_tabs.setCurrentIndex(SECTIONS.index("contract"))
            self._session.set_input({**state, "contract": text})
        elif self._section == "code":
            self._session.set_input(
                {**state, "text": text, "language": language_of_name(file.name) or state["language"]}
            )
        else:
            self._set_text(text)

    def set_text(self, text: str) -> None:
        """Types a text at once, as the user would; for the tests."""
        self.editor.setPlainText(text)
        self._commit_text()

    def _show_file_error(self, text: str) -> None:
        self._file_error = text
        self.refresh()

    def _clear(self) -> None:
        self._file_error = None
        self._set_text("")

    def _typed(self) -> None:
        if not self._updating:
            self._file_error = None
            self._timer.start()

    def _commit_text(self) -> None:
        self._timer.stop()
        text = self.editor.toPlainText()
        if text != self._text():
            self._set_text(text)

    # Display

    def refresh(self) -> None:
        t = self._i18n.t
        session = self._session
        state = session.input
        read = session.read
        self._updating = True
        self.title.setText(t.workspace_parts["controllers"])

        options = [(t.language_auto, "auto"), *((t.language_names[language.ID], language.ID) for language in LANGUAGES)]
        self.language.clear()
        for text, value in options:
            self.language.addItem(text, value)
        self.language.setCurrentIndex(next(i for i, (_text, value) in enumerate(options) if value == state["language"]))
        self.language.setAccessibleName(t.code_language_label)
        self.language.setToolTip(t.code_language_label)
        self.open_button.setText(t.open_file)
        self.clear_button.setText(t.clear)
        self.clear_button.setEnabled(self._text() != "")

        for index, section in enumerate(SECTIONS):
            self.section_tabs.setTabText(index, t.input_sections[section])
        self.section_tabs.setAccessibleName(t.input_sections_label)

        self.editor.setPlaceholderText(getattr(t, f"{self._section}_placeholder"))
        self.editor.setAccessibleName(getattr(t, f"{self._section}_input_label"))
        language = read["language"] if read["state"] == "read" else None
        if language is None and state["language"] != "auto":
            language = state["language"]
        highlighting = "json" if self._section == "contract" else language or "text"
        if highlighting != self._highlighting:
            self._highlighting = highlighting
            self.editor.set_language(highlighting)
        # Text being typed is not replaced: it reaches the session once typing pauses
        if self.editor.toPlainText() != self._text() and not self._timer.isActive():
            self.editor.setPlainText(self._text())

        text, role, line = self._status()
        self.editor.highlight_error_line(line)
        self.status.setText(text)
        set_role(self.status, role)
        self._updating = False

    def _status(self) -> tuple[str, str, int | None]:
        """The footer line of the section shown, its tone, and the line of the error to highlight."""
        t = self._i18n.t
        read = self._session.read
        if self._file_error:
            return self._file_error, "error", None
        if self._section == "code":
            if read["state"] == "empty":
                return t.controllers_waiting, "muted", None
            result = read["result"]
            if not result["ok"]:
                return (*self._error(result["error"]), result["error"].get("line"))
            surface = result["surface"]
            components = surface["components"]
            if not components:
                return t.no_controllers, "warning", None
            summary = t.read_summary(t.language_names[surface["language"]], len(components), len(surface["types"]))
            received = self._session.input.get("receivedFrom")
            if received:
                summary = f"{t.received_from(received)} · {summary}"
            with_http = sum(1 for http in read["http"].values() if has_http(http))
            if with_http:
                summary = f"{summary} · {t.with_http(with_http)}"
            return summary, "success", None
        if read["state"] != "read" or not read["result"]["ok"]:
            return t.contract_wait_code, "muted", None
        contract = read["contract"]
        if contract["state"] == "empty":
            return t.contract_waiting, "muted", None
        if contract["state"] == "error":
            return t.contract_errors[contract["error"]["error"]], "error", None
        return t.contract_summary(contract["matched"]), "success" if contract["matched"] > 0 else "warning", None

    def _error(self, error: dict) -> tuple[str, str]:
        """A reading error with its position first, when it has one."""
        t = self._i18n.t
        message = t.read_errors[error["code"]]
        if error.get("line") is not None:
            message = f"{t.position(error['line'], error.get('column') or 1)} · {message}"
        return message, "error"
