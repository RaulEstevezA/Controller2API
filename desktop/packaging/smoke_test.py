"""Checks that the packaged app works: run as `Controller2API --smoke-test`.

PyInstaller only bundles what it sees imported, and data files only when the spec lists them, so the executable can
miss something even though every test passes. This opens the window and shows it in both languages, then exits
with 0. Each later stage adds its own check here (reading controllers, writing the HTTP layer, saving the .zip).
"""

import sys

from PySide6.QtCore import QEvent, QTimer


def check(window) -> None:
    for language in ("en", "es"):
        window._i18n.set_language(language)
        assert all(pane.title.text() for pane in window.panes.values()), language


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
