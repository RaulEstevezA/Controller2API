"""Project pane: the settings of the HTTP layer (the framework, only among the ones of the controllers' language;
whether the user already has an application of it; the authentication; the validation; who may call an endpoint left
to the project), whether those settings are verified, the warnings of the security they leave to the user
(decision 29), the tree of generated files with a viewer, and the ways to take them: copy, save one file or all of
them as a .zip. Everything is written on this computer. Mirrors web/src/components/project/ProjectPane.tsx and
FileTree.tsx.
"""

import re
from pathlib import Path

from PySide6.QtCore import Qt, QTimer
from PySide6.QtWidgets import (
    QApplication,
    QComboBox,
    QFileDialog,
    QGridLayout,
    QLabel,
    QPushButton,
    QSplitter,
    QTreeWidget,
    QTreeWidgetItem,
    QVBoxLayout,
)

from ..core.export.zip import create_zip
from ..core.generate.registry import files_to_merge
from ..core.generate.settings import FRAMEWORKS, framework_for
from ..core.generate.verified import is_verified
from .code_view import CodeView
from .i18n import I18n
from .pane import Pane, section
from .paths import in_downloads
from .session import Session
from .widgets import field_label, muted, set_role

_TODO = re.compile(r"\bTODO\b")
_PATH_ROLE = Qt.ItemDataRole.UserRole

AUTHS = ("apiKey", "jwt", "none")
VALIDATIONS = ("http", "rules", "none")
DEFAULT_ACCESSES = ("authenticated", "public")

# Name of the .zip and of its folder, as in the web version
ARCHIVE = "api"

# The notes of the project, shown first: they say what was written and what is left
NOTES = "HTTP-LAYER.md"

# The highlighting of a generated file, by its extension. Mirrors languageOfFile in editorLanguages.ts
_BY_EXTENSION = {
    "py": "python",
    "ts": "typescript",
    "js": "javascript",
    "mjs": "javascript",
    "java": "java",
    "cs": "csharp",
    "csproj": "xml",
    "php": "php",
    "json": "json",
    "xml": "xml",
    "md": "markdown",
    "toml": "toml",
    "yaml": "yaml",
    "yml": "yaml",
}


def language_of_file(path: str) -> str:
    name = path.split("/")[-1]
    if name == ".env.example" or name.endswith((".properties", ".ini")):
        return "properties"
    extension = name[name.rfind(".") + 1 :].lower() if "." in name else ""
    return _BY_EXTENSION.get(extension, "text")


def build_tree(files: list[dict]) -> dict:
    """Folders and files as nested {"folders": {name: folder}, "files": [file]}."""
    root: dict = {"folders": {}, "files": []}
    for file in files:
        folder = root
        for part in file["path"].split("/")[:-1]:
            folder = folder["folders"].setdefault(part, {"folders": {}, "files": []})
        folder["files"].append(file)
    return root


class ProjectPane(Pane):
    def __init__(self, i18n: I18n, session: Session):
        super().__init__()
        self._i18n = i18n
        self._session = session
        self._chosen: str | None = None
        self._tree_key: tuple = ()
        # Last saved path, for the tests and the message
        self.last_saved: str | None = None

        self._copied = QTimer(self)
        self._copied.setSingleShot(True)
        self._copied.setInterval(2000)
        self._copied.timeout.connect(self.refresh)

        settings = section()
        grid = QGridLayout(settings)
        grid.setContentsMargins(14, 0, 14, 8)
        grid.setHorizontalSpacing(16)
        grid.setVerticalSpacing(4)
        self.controls: dict[str, tuple[QLabel, QComboBox]] = {}
        for column, (key, apply) in enumerate(
            (
                ("framework", lambda value: session.set_settings(framework=value)),
                ("hasApp", lambda value: session.set_settings(hasApp=value)),
                ("auth", lambda value: session.set_settings(auth=value)),
                ("validation", lambda value: session.set_settings(validation=value)),
                ("defaultAccess", lambda value: session.set_settings(defaultAccess=value)),
            )
        ):
            label = field_label("")
            control = QComboBox()
            control.activated.connect(lambda index, control=control, apply=apply: apply(control.itemData(index)))
            label.setBuddy(control)
            grid.addWidget(label, 0, column)
            grid.addWidget(control, 1, column)
            self.controls[key] = (label, control)
        grid.setColumnStretch(len(self.controls), 1)
        self.body.addWidget(settings)

        notes = section()
        notes_layout = QVBoxLayout(notes)
        notes_layout.setContentsMargins(14, 0, 14, 8)
        notes_layout.setSpacing(6)
        self.app_notice = muted("")
        self.merge_notice = QLabel()
        self.no_auth_notice = QLabel()
        self.key_roles_notice = muted("")
        self.ownership_notice = QLabel()
        for label in (self.merge_notice, self.no_auth_notice, self.ownership_notice):
            label.setWordWrap(True)
            set_role(label, "warningBox")
        self.not_done_notice = muted("")
        self.verified = QLabel()
        self.verified.setWordWrap(True)
        for label in (
            self.app_notice,
            self.merge_notice,
            self.no_auth_notice,
            self.key_roles_notice,
            self.ownership_notice,
            self.not_done_notice,
            self.verified,
        ):
            notes_layout.addWidget(label)
        self.body.addWidget(notes)

        self.empty = muted("")
        empty_holder = section()
        empty_layout = QVBoxLayout(empty_holder)
        empty_layout.setContentsMargins(14, 4, 14, 14)
        empty_layout.addWidget(self.empty)
        empty_layout.addStretch()
        self._empty_holder = empty_holder
        self.body.addWidget(empty_holder, 1)

        self.tree = QTreeWidget()
        self.tree.setHeaderHidden(True)
        self.tree.currentItemChanged.connect(self._choose)
        self.code = CodeView("text", read_only=True)
        self.browser = QSplitter(Qt.Orientation.Horizontal)
        self.browser.addWidget(self.tree)
        self.browser.addWidget(self.code)
        self.browser.setChildrenCollapsible(False)
        self.browser.setSizes([280, 900])
        self.body.addWidget(self.browser, 1)

        self.file_label = QLabel()
        self.file_label.setWordWrap(True)
        self.footer.addWidget(self.file_label, 1)
        self.copy_button = QPushButton()
        self.copy_button.clicked.connect(self.copy_file)
        self.save_file_button = QPushButton()
        self.save_file_button.clicked.connect(lambda: self.save_file())
        self.zip_button = QPushButton()
        self.zip_button.setProperty("primary", True)
        self.zip_button.clicked.connect(lambda: self.save_zip())
        for button in (self.copy_button, self.save_file_button, self.zip_button):
            self.footer.addWidget(button)

        i18n.changed.connect(self._retranslate)
        session.output_changed.connect(self.refresh)
        self._retranslate()

    # Actions

    @property
    def file(self) -> dict | None:
        """The chosen file while it exists; the notes otherwise, which say what was written and what is left."""
        files = self._session.files
        return (
            next((item for item in files if item["path"] == self._chosen), None)
            or next((item for item in files if item["path"] == NOTES), None)
            or (files[0] if files else None)
        )

    def select(self, path: str) -> None:
        self._chosen = path
        self.refresh()

    def _choose(self, item: QTreeWidgetItem | None, _previous=None) -> None:
        path = item.data(0, _PATH_ROLE) if item else None
        if path and path != self._chosen:
            self._chosen = path
            self.refresh()

    def copy_file(self) -> None:
        file = self.file
        if file:
            QApplication.clipboard().setText(file["content"])
            self.copy_button.setText(self._i18n.t.copied)
            self._copied.start()

    def save_file(self, path: str | None = None) -> None:
        file = self.file
        if not file:
            return
        name = file["path"].split("/")[-1]
        target = path or QFileDialog.getSaveFileName(self, self._i18n.t.save_file, in_downloads(name))[0]
        if target:
            Path(target).write_text(file["content"], encoding="utf-8")
            self._saved(target)

    def save_zip(self, path: str | None = None) -> None:
        files = self._session.files
        if not files:
            return
        name = f"{ARCHIVE}.zip"
        target = path or QFileDialog.getSaveFileName(self, self._i18n.t.save_file, in_downloads(name), "ZIP (*.zip)")[0]
        if target:
            archive = create_zip([{"name": f"{ARCHIVE}/{item['path']}", "content": item["content"]} for item in files])
            Path(target).write_bytes(archive)
            self._saved(target)

    def _saved(self, target: str) -> None:
        self.last_saved = target
        self.file_label.setText(self._i18n.t.saved(Path(target).name))

    # Display

    def _retranslate(self) -> None:
        self._tree_key = ()
        self.refresh()

    def _fill(self, key: str, label: str, items: list[tuple[str, object]], current, enabled: bool = True) -> None:
        text, control = self.controls[key]
        text.setText(label)
        control.clear()
        for item_text, value in items:
            control.addItem(item_text, value)
        control.setCurrentIndex(next((index for index, (_t, value) in enumerate(items) if value == current), 0))
        control.setEnabled(enabled)
        control.setAccessibleName(label)

    def _settings_form(self) -> None:
        t = self._i18n.t
        session = self._session
        settings = session.settings
        language = session.language
        framework = framework_for(language, settings) if language else None
        frameworks = FRAMEWORKS[language] if language else []
        if framework is None:
            self._fill("framework", t.framework_label, [(t.no_language, None)], None, enabled=False)
        else:
            items = [(t.frameworks[item], item) for item in frameworks]
            self._fill("framework", t.framework_label, items, framework, enabled=len(frameworks) > 1)
        has_app = [(t.has_app_yes, True), (t.has_app_no, False)]
        self._fill("hasApp", t.has_app_label(t.frameworks[framework] if framework else ""), has_app, settings["hasApp"])
        self._fill("auth", t.auth_label, [(t.auths[item], item) for item in AUTHS], settings["auth"])
        validations = [(t.validations[item], item) for item in VALIDATIONS]
        self._fill("validation", t.validation_label, validations, settings["validation"])
        accesses = [(t.accesses[item], item) for item in DEFAULT_ACCESSES]
        self._fill(
            "defaultAccess", t.default_access_label, accesses, settings["defaultAccess"], settings["auth"] != "none"
        )

        # The warnings of decision 29: what the layer cannot do well is said beside the setting it depends on
        resources = (session.plan or {}).get("resources", [])
        endpoints = [endpoint for resource in resources for endpoint in resource["endpoints"]]
        ownership = sum(1 for endpoint in endpoints if endpoint["ownership"] and not endpoint["declared"])
        self.app_notice.setText(t.has_app_notice if settings["hasApp"] else t.no_app_notice)
        # Decision 30: the minimal application's own files must be merged into the project's, not replace them
        merged = [] if settings["hasApp"] else files_to_merge(session.files)
        self.merge_notice.setText(t.merge_notice([path.split("/")[-1] for path in merged]) if merged else "")
        self.merge_notice.setVisible(bool(merged))
        self.no_auth_notice.setText(t.no_auth_notice)
        self.no_auth_notice.setVisible(settings["auth"] == "none")
        self.key_roles_notice.setText(t.key_roles_notice)
        self.key_roles_notice.setVisible(settings["auth"] == "apiKey" and session.asks_roles)
        self.ownership_notice.setText(t.ownership_notice(ownership))
        self.ownership_notice.setVisible(ownership > 0)
        self.not_done_notice.setText(t.not_done_notice)
        self.verified.setVisible(framework is not None)
        if framework is not None:
            verified = is_verified(framework, settings)
            self.verified.setText(t.verified if verified else t.not_verified)
            set_role(self.verified, "success" if verified else "muted")

    def _fill_tree(self, files: list[dict]) -> None:
        key = tuple(item["path"] for item in files)
        if key == self._tree_key:
            return
        self._tree_key = key
        self.tree.blockSignals(True)
        self.tree.clear()
        self.tree.setAccessibleName(self._i18n.t.file_tree_label)

        def add(parent, folder: dict) -> None:
            for name in sorted(folder["folders"], key=str.lower):
                node = QTreeWidgetItem(parent, [f"{name}/"])
                add(node, folder["folders"][name])
                node.setExpanded(True)
            for file in sorted(folder["files"], key=lambda item: item["path"].lower()):
                leaf = QTreeWidgetItem(parent, [file["path"].split("/")[-1]])
                leaf.setData(0, _PATH_ROLE, file["path"])
                leaf.setToolTip(0, file["path"])

        add(self.tree.invisibleRootItem(), build_tree(files))
        self.tree.blockSignals(False)

    def _select_in_tree(self, path: str) -> None:
        pending = [self.tree.topLevelItem(i) for i in range(self.tree.topLevelItemCount())]
        while pending:
            item = pending.pop()
            if item.data(0, _PATH_ROLE) == path:
                if self.tree.currentItem() is not item:
                    self.tree.blockSignals(True)
                    self.tree.setCurrentItem(item)
                    self.tree.blockSignals(False)
                return
            pending.extend(item.child(i) for i in range(item.childCount()))

    def refresh(self) -> None:
        t = self._i18n.t
        files = self._session.files
        file = self.file
        self.title.setText(t.workspace_parts["project"])
        self.setAccessibleName(t.settings_label)
        self._settings_form()
        showing = bool(files)
        self.browser.setVisible(showing)
        self._empty_holder.setVisible(not showing)
        empty = t.project_empty if self._session.plan is None else t.nothing_to_write
        self.empty.setText(empty)
        if showing:
            self._fill_tree(files)
            if file:
                self._select_in_tree(file["path"])
                self.code.set_language(language_of_file(file["path"]))
                self.code.set_text_keeping_position(file["content"])
                self.code.setAccessibleName(t.file_label(file["path"]))
        else:
            self._tree_key = ()
            self.tree.clear()
            self.code.setPlainText("")

        todos = sum(len(_TODO.findall(item["content"])) for item in files)
        text = file["path"] if file else empty
        if files and todos > 0:
            text += f" · {t.todo_count(todos)}"
        self.file_label.setText(text)
        set_role(self.file_label, "mono" if file else "muted")
        if not self._copied.isActive():
            self.copy_button.setText(t.copy)
        self.copy_button.setEnabled(file is not None)
        self.save_file_button.setText(t.save_file)
        self.save_file_button.setEnabled(file is not None)
        self.zip_button.setText(t.save_zip(len(files)))
        self.zip_button.setEnabled(bool(files))
