"""What the window shows and works with: the input and what was read from it. Mirrors the state of web/src/App.tsx.
Later stages add the endpoint design with its undo history, the settings and the generated files.

Every change recomputes what depends on it and emits the signal of what changed, so the panes stay in sync. The
code is never stored: it may be private.
"""

from PySide6.QtCore import QObject, QSettings, Signal

from ..controller_input import EMPTY_INPUT, read_controllers
from ..examples import example_of


class Session(QObject):
    """The state of the window. Panes read its attributes and call its methods; they never keep a copy."""

    input_changed = Signal()

    def __init__(self, settings: QSettings):
        super().__init__()
        self._settings = settings
        self.input = dict(EMPTY_INPUT)
        self.read = read_controllers(self.input)

    def has_work(self) -> bool:
        return self.input["text"].strip() != ""

    def set_input(self, state: dict) -> None:
        """A new input; emptying the code forgets who handed it over."""
        if state == self.input:
            return
        if state["text"].strip() == "":
            state = {key: value for key, value in state.items() if key != "receivedFrom"}
        self.input = state
        self.read = read_controllers(state)
        self.input_changed.emit()

    def load_example(self, example_id: str) -> None:
        example = example_of(example_id)
        self.set_input(
            {
                **EMPTY_INPUT,
                "text": example["text"],
                "language": example["language"],
                "contract": example.get("contract", ""),
            }
        )

    @property
    def language(self) -> str | None:
        """The language of the controllers read; None while nothing is read."""
        read = self.read
        return read["result"]["surface"]["language"] if read["state"] == "read" and read["result"]["ok"] else None

    @property
    def pending(self) -> int:
        """What waits for review in the analysis of the controllers."""
        read = self.read
        return read["analysis"]["pending"] if read["state"] == "read" and read["analysis"] else 0
