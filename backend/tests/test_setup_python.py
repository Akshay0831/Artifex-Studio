import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest


ROOT = Path(__file__).resolve().parents[2]
SETUP_PATH = ROOT / "setup.py"


class VersionInfo(tuple):
    def __new__(cls, major, minor, micro=0):
        return super().__new__(cls, (major, minor, micro))

    major = property(lambda self: self[0])
    minor = property(lambda self: self[1])
    micro = property(lambda self: self[2])


def load_setup_module():
    spec = importlib.util.spec_from_file_location("artifex_setup", SETUP_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize(
    ("major", "minor"),
    [(3, 10), (3, 11), (3, 12)],
)
def test_setup_accepts_supported_python_versions(major, minor):
    setup_module = load_setup_module()
    setup_module.sys = SimpleNamespace(
        version_info=VersionInfo(major, minor)
    )

    setup_module.SetupScript().check_python()


@pytest.mark.parametrize(
    ("major", "minor"),
    [(3, 9), (3, 13)],
)
def test_setup_rejects_unsupported_python_versions(major, minor):
    setup_module = load_setup_module()
    setup_module.sys = SimpleNamespace(
        version_info=VersionInfo(major, minor)
    )

    with pytest.raises(RuntimeError, match="Python 3\\.10 through 3\\.12"):
        setup_module.SetupScript().check_python()
