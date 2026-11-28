"""The window, without opening it (QT_QPA_PLATFORM=offscreen): the presentation, the three panes and the
language."""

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
