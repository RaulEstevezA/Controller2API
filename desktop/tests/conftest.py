import os

import pytest

# Interface tests run without opening windows
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")


@pytest.fixture
def window(tmp_path):
    """Main window with settings isolated in a temporary folder (no real preferences are touched)."""
    from PySide6.QtCore import QSettings

    QSettings.setDefaultFormat(QSettings.Format.IniFormat)
    QSettings.setPath(QSettings.Format.IniFormat, QSettings.Scope.UserScope, str(tmp_path))
    from controller2api.ui.app import create_app

    app, main_window = create_app([])
    main_window.show()
    main_window._i18n.set_language("en")
    yield main_window
    main_window.close()
    # Deleted now, not when the process ends, so pending deletions never meet a window already gone
    from PySide6.QtCore import QEvent

    main_window.deleteLater()
    app.sendPostedEvents(None, QEvent.Type.DeferredDelete)
