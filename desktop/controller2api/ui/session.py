"""What the window shows and works with: the input and what was read from it, the user's edits of the endpoint design
with their undo history, the settings of the HTTP layer and the files written from them. Mirrors the state of
web/src/App.tsx and its hooks (useHistory, useStoredState).

Every change recomputes what depends on it and emits the signal of what changed, so the panes stay in sync. The
settings are a preference and are stored (QSettings); the code never is: it may be private.
"""

import json

from PySide6.QtCore import QObject, QSettings, Signal

from ..controller_input import EMPTY_INPUT, design_input_of, read_controllers
from ..core.design.design import NO_EDITS, build_design, edit_endpoint, edit_resource
from ..core.design.validate import check_design
from ..core.generate.registry import generate_http
from ..core.generate.settings import DEFAULT_SETTINGS, normalize_settings
from ..examples import example_of

# Enough to undo a long review without keeping every change of a big design forever
HISTORY_LIMIT = 100

# Where the settings are kept, as the web version keeps them in localStorage
SETTINGS_KEY = "settings"


def _stored_settings(value) -> dict:
    """The stored settings, made consistent: a value from an older version may lack settings or hold old options."""
    try:
        stored = json.loads(value) if isinstance(value, str) else {}
    except ValueError:
        stored = {}
    return normalize_settings({**DEFAULT_SETTINGS, **(stored if isinstance(stored, dict) else {})})


class Session(QObject):
    """The state of the window. Panes read its attributes and call its methods; they never keep a copy."""

    input_changed = Signal()
    design_changed = Signal()
    output_changed = Signal()

    def __init__(self, settings: QSettings):
        super().__init__()
        self._settings = settings
        self.input = dict(EMPTY_INPUT)
        self.read = read_controllers(self.input)
        # The user's edits; the design is the proposal with them applied
        self.edits = NO_EDITS
        self._past: list[dict] = []
        self._future: list[dict] = []
        self.design: dict | None = None
        self.problems: list[dict] = []
        self.settings = _stored_settings(settings.value(SETTINGS_KEY))
        # The plan of the HTTP layer and its files, written from the design with the settings
        self.plan: dict | None = None
        self.files: list[dict] = []
        self._update()

    # Input

    def has_work(self) -> bool:
        return self.input["text"].strip() != ""

    def set_input(self, state: dict) -> None:
        """A new input; emptying the code starts over, as the edits belonged to the old code."""
        if state == self.input:
            return
        if state["text"].strip() == "":
            state = {key: value for key, value in state.items() if key != "receivedFrom"}
            self._restart()
        self.input = state
        self.read = read_controllers(state)
        self.input_changed.emit()
        self._update()

    def load_example(self, example_id: str) -> None:
        example = example_of(example_id)
        self._restart()
        state = {
            **EMPTY_INPUT,
            "text": example["text"],
            "language": example["language"],
            "contract": example.get("contract", ""),
        }
        if state == self.input:
            # The same example again: only the edits start over
            self._update()
            return
        self.set_input(state)

    @property
    def language(self) -> str | None:
        """The language of the controllers read; None while nothing is read."""
        read = self.read
        return read["result"]["surface"]["language"] if read["state"] == "read" and read["result"]["ok"] else None

    @property
    def pending(self) -> int:
        """What waits for the user: resources to confirm, endpoints to decide, and endpoints left out by an error."""
        errors = sum(1 for problem in self.problems if problem["severity"] == "error")
        return (self.design["pending"] if self.design else 0) + errors

    @property
    def asks_roles(self) -> bool:
        """The design gives some exposed endpoint to some roles, which an API key cannot tell apart."""
        return any(
            endpoint["exposed"] and endpoint["access"] == "roles"
            for resource in (self.design or {}).get("resources", [])
            for endpoint in resource["endpoints"]
        )

    # Settings

    def set_settings(self, **change) -> None:
        settings = normalize_settings({**self.settings, **change})
        if settings == self.settings:
            return
        self.settings = settings
        self._settings.setValue(SETTINGS_KEY, json.dumps(settings))
        self._generate()

    # Design and history

    @property
    def can_undo(self) -> bool:
        return bool(self._past)

    @property
    def can_redo(self) -> bool:
        return bool(self._future)

    @property
    def edited(self) -> bool:
        return self.edits != NO_EDITS

    def _push(self, edits: dict) -> None:
        """A user change: it can be undone."""
        if edits == self.edits:
            return
        self._past.append(self.edits)
        del self._past[:-HISTORY_LIMIT]
        self._future.clear()
        self.edits = edits
        self._update()

    def edit_endpoint(self, endpoint_id: str, change: dict) -> None:
        self._push(edit_endpoint(self.edits, endpoint_id, change))

    def edit_resource(self, controller: str, change: dict) -> None:
        self._push(edit_resource(self.edits, controller, change))

    def reset_design(self) -> None:
        """Back to the proposal; it can be undone."""
        self._push(NO_EDITS)

    def undo(self) -> None:
        if self._past:
            self._future.insert(0, self.edits)
            self.edits = self._past.pop()
            self._update()

    def redo(self) -> None:
        if self._future:
            self._past.append(self.edits)
            self.edits = self._future.pop(0)
            self._update()

    def _restart(self) -> None:
        """Another code: the history starts over."""
        self._past.clear()
        self._future.clear()
        self.edits = NO_EDITS

    def _update(self) -> None:
        design_input = design_input_of(self.read)
        self.design = build_design(design_input, self.edits) if design_input else None
        self.problems = check_design(self.design) if self.design else []
        self.design_changed.emit()
        self._generate()

    def _generate(self) -> None:
        """There is no Generate button: the files follow the code, the design and the settings."""
        read = self.read
        written = None
        if self.design and read["state"] == "read" and read["result"]["ok"]:
            contract = read["contract"]["contract"] if read["contract"]["state"] == "read" else None
            written = generate_http(self.design, self.problems, read["result"]["surface"], contract, self.settings)
        self.plan = written["plan"] if written else None
        self.files = written["files"] if written else []
        self.output_changed.emit()
