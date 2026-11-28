"""Endpoints pane: the proposed endpoints, one card per controller, which the user reviews before anything is written
(personal_web_style patterns/preview-before-action.md). Each card says what the API may do with its resource, which
waits for confirmation; each endpoint can be left out, given another verb, path or access, or decided when its kind
waits for review. Every edit can be undone, and Reset goes back to the proposal. Mirrors
web/src/components/endpoints/EndpointsPane.tsx.

The content is rebuilt on every change of the design; the control that had the focus gets it back by its accessible
name, so a keyboard user does not lose their place.
"""

from PySide6.QtWidgets import (
    QApplication,
    QCheckBox,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLayout,
    QLineEdit,
    QPushButton,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from ..core.design.design import ACCESS_GROUPS, HTTP_METHODS
from .i18n import I18n
from .pane import Pane
from .session import Session
from .widgets import badge, clear_layout, combo, confidence_badge, mono, muted, set_role, small_button

KINDS = ("create", "get", "list", "update", "delete", "find", "listByParent", "link", "unlink", "custom")
ACCESSES = ("default", "public", "authenticated", "roles")


def _commit_line(text: str, name: str, on_commit) -> QLineEdit:
    """A text field that applies its value when the user leaves it or presses Enter, so each edit is one undo step."""
    field = QLineEdit(text)
    field.setAccessibleName(name)

    def commit() -> None:
        if field.text() != text:
            on_commit(field.text())

    field.editingFinished.connect(commit)
    return field


class EndpointsPane(Pane):
    def __init__(self, i18n: I18n, session: Session):
        super().__init__()
        self._i18n = i18n
        self._session = session
        # The review boxes the user opened
        self._open: set[str] = set()

        self.undo_button = QPushButton()
        self.undo_button.clicked.connect(session.undo)
        self.redo_button = QPushButton()
        self.redo_button.clicked.connect(session.redo)
        self.reset_button = QPushButton()
        self.reset_button.clicked.connect(session.reset_design)
        for button in (self.undo_button, self.redo_button, self.reset_button):
            self.header.addWidget(button)

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.content = QWidget()
        self.content_layout = QVBoxLayout(self.content)
        self.content_layout.setContentsMargins(14, 10, 14, 14)
        self.content_layout.setSpacing(12)
        # The content keeps its own height and scrolls, instead of being squeezed into the visible area
        self.content_layout.setSizeConstraint(QLayout.SizeConstraint.SetMinAndMaxSize)
        self.scroll.setWidget(self.content)
        self.body.addWidget(self.scroll, 1)

        self.status = QLabel()
        self.status.setWordWrap(True)
        self.footer.addWidget(self.status, 1)

        i18n.changed.connect(self.refresh)
        session.design_changed.connect(self.refresh)
        self.refresh()

    def _toggle(self, key: str) -> None:
        self._open ^= {key}
        self.refresh()

    # Display

    def refresh(self) -> None:
        t = self._i18n.t
        session = self._session
        design = session.design
        self.title.setText(t.workspace_parts["endpoints"])
        self.undo_button.setText(t.undo)
        self.undo_button.setToolTip(t.undo_shortcut)
        self.undo_button.setEnabled(session.can_undo)
        self.redo_button.setText(t.redo)
        self.redo_button.setToolTip(t.redo_shortcut)
        self.redo_button.setEnabled(session.can_redo)
        self.reset_button.setText(t.reset)
        self.reset_button.setEnabled(session.edited)

        focused = QApplication.focusWidget()
        focused_name = focused.accessibleName() if focused and self.content.isAncestorOf(focused) else None
        clear_layout(self.content_layout)
        if not design or not design["resources"]:
            self.content_layout.addWidget(muted(t.endpoints_waiting))
        else:
            self._review(design)
            for resource in design["resources"]:
                self.content_layout.addWidget(self._card(resource))
        self.content_layout.addStretch()
        if focused_name:
            for widget in self.content.findChildren(QWidget):
                if widget.accessibleName() == focused_name and widget.isVisibleTo(self.content):
                    widget.setFocus()
                    break
        total = session.pending
        self.status.setText(t.pending_summary(total) if total > 0 else "")
        set_role(self.status, "warning" if total > 0 else "muted")

    def _folded(self, key: str, summary: str, lines: list[str]) -> QFrame:
        """A review box: its summary with the count, and the list it folds."""
        box = QFrame()
        box.setObjectName("reviewBox")
        layout = QVBoxLayout(box)
        layout.setContentsMargins(12, 8, 12, 8)
        layout.setSpacing(4)
        opened = key in self._open
        toggle = QPushButton(f"{'▼' if opened else '▶'} {summary}")
        toggle.setProperty("link", True)
        toggle.setAccessibleName(summary)
        toggle.clicked.connect(lambda: self._toggle(key))
        layout.addWidget(toggle)
        if opened:
            for line in lines:
                label = muted(line)
                layout.addWidget(label)
        return box

    def _review(self, design: dict) -> None:
        """What waits for the user, the errors and the warnings, before the cards."""
        t = self._i18n.t
        waiting = [
            t.confirm_access_of(resource["controller"])
            for resource in design["resources"]
            if not resource["access"]["confirmed"] and resource["endpoints"]
        ] + [
            endpoint["id"]
            for resource in design["resources"]
            for endpoint in resource["endpoints"]
            if endpoint["included"] and endpoint["pending"]
        ]
        if waiting:
            self.content_layout.addWidget(self._folded("review", t.pending_summary(len(waiting)), waiting))
        problems = self._session.problems
        errors = [t.problem(problem) for problem in problems if problem["severity"] == "error"]
        warnings = [t.problem(problem) for problem in problems if problem["severity"] == "warning"]
        if errors:
            self.content_layout.addWidget(self._folded("errors", t.errors_summary(len(errors)), errors))
        if warnings:
            self.content_layout.addWidget(self._folded("warnings", t.warnings_summary(len(warnings)), warnings))

    def _card(self, resource: dict) -> QFrame:
        t = self._i18n.t
        session = self._session
        controller = resource["controller"]
        access = resource["access"]
        card = QFrame()
        card.setObjectName("row")
        card.setAccessibleName(controller)
        layout = QVBoxLayout(card)
        layout.setContentsMargins(14, 10, 14, 10)
        layout.setSpacing(8)

        header = QHBoxLayout()
        header.addWidget(mono(controller))
        if resource["resource"]:
            header.addWidget(badge(resource["resource"]))
        header.addStretch()
        layout.addLayout(header)

        base = QHBoxLayout()
        base.addWidget(muted(t.base_path, wrap=False))
        base.addWidget(
            _commit_line(
                resource["base"],
                t.base_path_of(controller),
                lambda text: session.edit_resource(controller, {"base": text}),
            ),
            1,
        )
        if resource["baseDeclared"]:
            base.addWidget(badge(t.declared_by_controller, "success"))
        layout.addLayout(base)

        box = QFrame()
        box.setObjectName("reviewBox" if not access["confirmed"] else "row")
        box_layout = QVBoxLayout(box)
        box_layout.setContentsMargins(12, 8, 12, 8)
        title = QLabel(t.access_of(resource["resource"] or controller))
        title.setProperty("role", "sectionTitle")
        box_layout.addWidget(title)
        if not access["confirmed"]:
            box_layout.addWidget(muted(t.access_review))
        groups = QHBoxLayout()
        for group in ACCESS_GROUPS:
            if group not in access["available"]:
                continue
            check = QCheckBox(t.groups[group])
            check.setChecked(access["allowed"][group])
            check.setAccessibleName(f"{controller} {t.groups[group]}")
            check.toggled.connect(
                lambda checked, group=group: session.edit_resource(controller, {"allowed": {group: checked}})
            )
            groups.addWidget(check)
        groups.addStretch()
        box_layout.addLayout(groups)
        actions = QHBoxLayout()
        if access["confirmed"]:
            actions.addWidget(badge(t.access_confirmed, "success"))
            again = small_button(t.review_again)
            again.clicked.connect(lambda: session.edit_resource(controller, {"confirmed": False}))
            actions.addWidget(again)
        else:
            confirm = small_button(t.confirm_access, primary=True)
            confirm.setAccessibleName(t.confirm_access_of(controller))
            confirm.clicked.connect(lambda: session.edit_resource(controller, {"confirmed": True}))
            actions.addWidget(confirm)
        actions.addStretch()
        box_layout.addLayout(actions)
        layout.addWidget(box)

        for endpoint in resource["endpoints"]:
            allowed = endpoint["group"] == "custom" or access["allowed"][endpoint["group"]]
            layout.addWidget(self._endpoint(endpoint, allowed))
        return card

    def _endpoint(self, endpoint: dict, allowed: bool) -> QWidget:
        t = self._i18n.t
        session = self._session
        name = endpoint["operation"]
        endpoint_id = endpoint["id"]
        row = QWidget()
        layout = QVBoxLayout(row)
        layout.setContentsMargins(0, 6, 0, 6)
        layout.setSpacing(4)

        first = QHBoxLayout()
        include = QCheckBox()
        include.setChecked(endpoint["included"])
        include.setAccessibleName(t.include_endpoint(name))
        include.toggled.connect(lambda checked: session.edit_endpoint(endpoint_id, {"included": checked}))
        first.addWidget(include)
        method = combo(
            [(item, item) for item in HTTP_METHODS],
            endpoint["method"],
            lambda value: session.edit_endpoint(endpoint_id, {"method": value}),
        )
        method.setAccessibleName(t.method_of(name))
        first.addWidget(method)
        path = _commit_line(
            endpoint["path"], t.path_of(name), lambda text: session.edit_endpoint(endpoint_id, {"path": text})
        )
        path.setProperty("mono", True)
        first.addWidget(path, 1)
        if endpoint["pending"] and endpoint["included"]:
            confirm = small_button(t.confirm)
            confirm.setAccessibleName(f"{t.confirm} {endpoint_id}")
            confirm.clicked.connect(lambda: session.edit_endpoint(endpoint_id, {"kind": endpoint["kind"]}))
            first.addWidget(confirm)
        if endpoint["declared"]:
            first.addWidget(badge(t.declared, "success"))
        if endpoint["pending"]:
            state = "conflict" if endpoint["confidence"] == "conflict" else "review"
        else:
            state = "manual" if endpoint["edited"] else endpoint["confidence"]
        first.addWidget(confidence_badge(t, state, " ".join(t.reason(reason) for reason in endpoint["reasons"])))
        if endpoint["exposed"]:
            first.addWidget(badge(t.exposed, "accent"))
        layout.addLayout(first)

        second = QHBoxLayout()
        second.setContentsMargins(26, 0, 0, 0)
        detail = mono(f"{name} · {endpoint['status']}")
        detail.setToolTip(endpoint["summary"])
        second.addWidget(detail)
        kind = combo(
            [(t.kinds[item], item) for item in KINDS],
            endpoint["kind"],
            lambda value: session.edit_endpoint(endpoint_id, {"kind": value}),
        )
        kind.setAccessibleName(t.kind_of(name))
        second.addWidget(kind)
        access = combo(
            [(t.accesses[item], item) for item in ACCESSES],
            endpoint["access"],
            lambda value: session.edit_endpoint(endpoint_id, {"access": value}),
        )
        access.setAccessibleName(t.access_of_endpoint(name))
        second.addWidget(access)
        if endpoint["access"] == "roles":
            roles = _commit_line(
                ", ".join(endpoint["roles"]),
                t.roles_of(name),
                lambda text: session.edit_endpoint(
                    endpoint_id, {"roles": [role.strip() for role in text.split(",") if role.strip()]}
                ),
            )
            second.addWidget(roles)
        second.addStretch()
        layout.addLayout(second)

        for problem in (item for item in self._session.problems if item.get("endpoint") == endpoint_id):
            label = muted(t.problem(problem))
            set_role(label, "error" if problem["severity"] == "error" else "warning")
            layout.addWidget(label)
        if not endpoint["included"] or not allowed:
            for widget in (path, detail):
                widget.setEnabled(False)
        return row
