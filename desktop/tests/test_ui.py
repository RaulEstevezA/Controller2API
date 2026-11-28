"""The window, without opening it (QT_QPA_PLATFORM=offscreen): the presentation, the three panes and the
language."""

from PySide6.QtWidgets import QPushButton

from controller2api.ui.i18n import EN, ES


def test_both_languages_have_the_same_texts():
    assert sorted(vars(EN)) == sorted(vars(ES))
    for key in ("workspace_parts", "empty_parts"):
        assert sorted(getattr(EN, key)) == sorted(getattr(ES, key))


def test_shows_the_three_parts_of_the_workspace(window):
    assert [pane.title.text() for pane in window.panes.values()] == ["Controllers", "Endpoints", "Project"]
    assert window.description.text() == EN.intro_description


def test_changes_the_language_and_remembers_it(window):
    window._i18n.set_language("es")
    assert window.panes["controllers"].title.text() == "Controladores"
    assert window.tagline.text() == ES.tagline
    assert window._i18n._settings.value("language") == "es"


def test_loads_an_example_and_says_what_was_read(window):
    pane = window.controllers_pane
    assert pane.status.text() == "Paste or open your controllers to start."
    window.load_example("shop")
    assert pane.status.text() == "Java · 1 controller, 3 other types"
    pane.section_tabs.setCurrentIndex(1)
    assert pane.status.text() == "6 operations of the code made sure by the contract"


def test_says_when_a_controller_already_has_http(window):
    window.load_example("tasks")
    assert window.controllers_pane.status.text() == "TypeScript · 1 controller, 3 other types · 1 with HTTP of its own"


def test_reads_what_is_typed(window):
    window.controllers_pane.set_text(
        "package app;\n\npublic class OrderController { public Order get(Long id) { return null; } }"
    )
    assert window.session.read["result"]["surface"]["components"][0]["name"] == "OrderController"


def test_exposes_the_endpoints_once_the_access_is_confirmed_and_undoes_it(window):
    window.load_example("shop")
    session = window.session
    assert not any(endpoint["exposed"] for endpoint in session.design["resources"][0]["endpoints"])
    confirm = next(
        button
        for button in window.endpoints_pane.content.findChildren(QPushButton)
        if button.accessibleName() == "ProductController: what the API may do"
    )
    confirm.click()
    exposed = [endpoint["kind"] for endpoint in session.design["resources"][0]["endpoints"] if endpoint["exposed"]]
    assert exposed == ["create", "get", "listByParent", "update", "delete"]
    session.undo()
    assert not any(endpoint["exposed"] for endpoint in session.design["resources"][0]["endpoints"])
    session.redo()
    window.endpoints_pane.reset_button.click()
    assert session.edits == {"resources": {}, "endpoints": {}}
