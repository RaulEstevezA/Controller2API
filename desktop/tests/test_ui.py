"""The window, without opening it (QT_QPA_PLATFORM=offscreen): the presentation, the three panes and the
language."""

from PySide6.QtWidgets import QPushButton

from controller2api.ui.i18n import EN, ES


def test_both_languages_have_the_same_texts():
    assert sorted(vars(EN)) == sorted(vars(ES))
    for key in ("workspace_parts", "frameworks", "auths", "validations", "accesses"):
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


def _confirm_every_resource(session):
    for resource in session.design["resources"]:
        session.edit_resource(resource["controller"], {"confirmed": True})


def test_writes_the_http_layer_once_the_access_is_confirmed(window):
    window.load_example("shop")
    pane = window.project_pane
    assert pane.empty.text() == EN.nothing_to_write
    assert not pane.zip_button.isEnabled()
    _confirm_every_resource(window.session)
    paths = [file["path"] for file in window.session.files]
    assert "HTTP-LAYER.md" in paths and "openapi.json" in paths
    assert pane.file["path"] == "HTTP-LAYER.md"
    assert pane.controls["framework"][1].currentText() == "Spring Boot"
    assert not pane.controls["framework"][1].isEnabled()
    assert pane.verified.text() == EN.verified


def test_offers_only_the_frameworks_of_the_language_and_remembers_the_choice(window):
    window.load_example("library")
    _confirm_every_resource(window.session)
    control = window.project_pane.controls["framework"][1]
    assert [control.itemText(index) for index in range(control.count())] == ["FastAPI", "Django REST framework"]
    control.activated.emit(1)
    assert window.session.settings["framework"] == "djangoRest"
    assert any(file["path"].endswith("_views.py") for file in window.session.files)
    assert '"framework": "djangoRest"' in window.session._settings.value("settings")


def test_warns_of_the_security_the_settings_leave_to_the_user(window):
    window.load_example("shop")
    _confirm_every_resource(window.session)
    pane = window.project_pane
    window.session.set_settings(auth="none")
    assert not pane.no_auth_notice.isHidden()
    assert not pane.controls["defaultAccess"][1].isEnabled()
    window.session.set_settings(auth="jwt")
    assert pane.no_auth_notice.isHidden()


def test_saves_one_file_and_the_whole_project_as_a_zip(window, tmp_path):
    import zipfile

    window.load_example("tasks")
    _confirm_every_resource(window.session)
    pane = window.project_pane
    pane.save_file(str(tmp_path / "notes.md"))
    assert (tmp_path / "notes.md").read_text(encoding="utf-8").startswith("# HTTP layer")
    pane.save_zip(str(tmp_path / "api.zip"))
    names = zipfile.ZipFile(tmp_path / "api.zip").namelist()
    assert names == [f"api/{file['path']}" for file in window.session.files]
    assert pane.file_label.text() == EN.saved("api.zip")


def test_warns_that_the_minimal_application_brings_files_the_project_may_have(window):
    window.load_example("library")
    _confirm_every_resource(window.session)
    pane = window.project_pane
    assert pane.merge_notice.isHidden()
    window.session.set_settings(hasApp=False)
    assert not pane.merge_notice.isHidden()
    assert "requirements.txt" in pane.merge_notice.text()
    assert "## If your project already has some of these files" in next(
        file["content"] for file in window.session.files if file["path"] == "HTTP-LAYER.md"
    )
