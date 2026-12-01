"""Checks that the packaged app works: run as `Controller2API --smoke-test`.

PyInstaller only bundles what it sees imported, and data files only when the spec lists them, so the executable can
miss something even though every test passes. This opens the window, shows it in both languages and loads every
example (which reads the examples and the vocabularies of the languages from their JSON files), and writes the HTTP
layer of each one in every framework of its language (the writers are loaded by name, which PyInstaller cannot
follow), then exits with 0.
"""

import sys

from PySide6.QtCore import QEvent, QTimer


def check(window) -> None:
    from controller2api.core.generate.settings import FRAMEWORKS
    from controller2api.examples import EXAMPLES

    # The settings are the user's preference: they are put back as they were
    settings = dict(window.session.settings)
    language_before = window._i18n.language
    for language in ("en", "es"):
        window._i18n.set_language(language)
        assert all(pane.title.text() for pane in window.panes.values()), language
    for example in EXAMPLES:
        window.session.load_example(example["id"])
        read = window.session.read
        assert read["state"] == "read" and read["result"]["ok"] and read["result"]["surface"]["components"], example[
            "id"
        ]
        for resource in window.session.design["resources"]:
            window.session.edit_resource(resource["controller"], {"confirmed": True})
        for framework in FRAMEWORKS[window.session.language]:
            window.session.set_settings(framework=framework)
            paths = [file["path"] for file in window.session.files]
            assert "HTTP-LAYER.md" in paths and "openapi.json" in paths, f"{example['id']} {framework}"
    window.session.set_settings(**settings)
    window._i18n.set_language(language_before)


def main() -> None:
    from controller2api.ui.app import create_app

    app, window = create_app([])
    window.show()

    def run() -> None:
        try:
            check(window)
        except Exception as error:
            print(f"Smoke test failed: {error!r}", file=sys.stderr, flush=True)
            app.exit(1)
        else:
            print("Smoke test passed", flush=True)
            app.exit(0)

    QTimer.singleShot(0, run)
    code = app.exec()
    # Deleted now, not when the process ends, so pending deletions never meet a window already gone
    # (on Linux that crashes the process after the test has passed)
    window.close()
    window.deleteLater()
    app.sendPostedEvents(None, QEvent.Type.DeferredDelete)
    app.processEvents()
    sys.exit(code)
