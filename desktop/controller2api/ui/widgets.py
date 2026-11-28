"""Small widgets shared by the panes: badges with a state as text (never color alone), buttons, labels and helpers.
Mirrors web/src/components/common/ (ConfidenceBadge.tsx and the shared classes of App.css)."""

from PySide6.QtWidgets import QComboBox, QLabel, QLayout, QPushButton, QWidget

# The tone of each state of a decision (personal_web_style patterns/confidence-states.md)
_TONES = {
    "exact": "success",
    "probable": "accent",
    "review": "warning",
    "conflict": "warning",
    "none": "",
    "manual": "accent",
}


def badge(text: str, tone: str = "") -> QLabel:
    """A pill with a short text; the tone colors its text and border."""
    label = QLabel(text)
    label.setProperty("role", "badge")
    if tone:
        label.setProperty("tone", tone)
    return label


def confidence_badge(t, confidence: str, reason: str = "") -> QLabel:
    """The state of a decision as text with a color, and why in the tooltip. Mirrors ConfidenceBadge.tsx."""
    label = badge(t.status[confidence], _TONES.get(confidence, ""))
    if reason:
        label.setToolTip(reason)
    return label


def small_button(text: str, primary: bool = False) -> QPushButton:
    """A button inside a row (Confirm), smaller than the pane's actions."""
    button = QPushButton(text)
    button.setProperty("small", True)
    if primary:
        button.setProperty("primary", True)
    return button


def muted(text: str, wrap: bool = True) -> QLabel:
    """Secondary text: descriptions, hints, empty states."""
    label = QLabel(text)
    label.setProperty("role", "muted")
    label.setWordWrap(wrap)
    return label


def mono(text: str, tone: str = "") -> QLabel:
    """A name of the code, in the monospace font."""
    label = QLabel(text)
    label.setProperty("role", "mono")
    if tone:
        label.setProperty("tone", tone)
    return label


def field_label(text: str) -> QLabel:
    """The label above a control."""
    label = QLabel(text)
    label.setProperty("role", "fieldLabel")
    return label


def combo(items: list[tuple[str, object]], current=None, on_choose=None) -> QComboBox:
    """A list of (text, value); on_choose receives the value the user picks."""
    widget = QComboBox()
    for text, data in items:
        widget.addItem(text, data)
    index = next((i for i, (_text, data) in enumerate(items) if data == current), 0)
    widget.setCurrentIndex(index)
    if on_choose:
        widget.activated.connect(lambda i: on_choose(items[i][1]))
    return widget


def set_role(label: QLabel, role: str) -> None:
    """Changes the role of a label and applies its style at once."""
    label.setProperty("role", role)
    label.style().unpolish(label)
    label.style().polish(label)


def clear_layout(layout: QLayout) -> None:
    """Removes and deletes every item of a layout, nested layouts included."""
    while layout.count():
        item = layout.takeAt(0)
        widget: QWidget | None = item.widget()
        if widget is not None:
            # Hidden now and deleted by Qt later, while it still has its parent
            widget.hide()
            widget.deleteLater()
        elif item.layout() is not None:
            clear_layout(item.layout())
