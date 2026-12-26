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


@pytest.mark.parametrize(
    ("python_version", "cuda_index_url"),
    [
        ((3, 10), "https://download.pytorch.org/whl/cu126"),
        ((3, 11), "https://download.pytorch.org/whl/cu132"),
        ((3, 12), "https://download.pytorch.org/whl/cu132"),
    ],
)
def test_windows_setup_installs_cuda_torch_for_supported_python_versions(
    monkeypatch, tmp_path, python_version, cuda_index_url
):
    setup_module = load_setup_module()
    setup_module.sys = SimpleNamespace(
        version_info=VersionInfo(*python_version)
    )
    script = setup_module.SetupScript()
    script.platform = "Windows"
    script.setup_path = tmp_path
    requirements = tmp_path / "backend" / "release_requirements.txt"
    requirements.parent.mkdir()
    requirements.touch()
    commands = []

    def fake_run(command, **kwargs):
        commands.append(command)
        if command[0] == "C:\\Windows\\System32\\nvidia-smi.exe":
            return SimpleNamespace(returncode=0, stdout="NVIDIA GeForce RTX 3060\n")
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(
        setup_module.shutil,
        "which",
        lambda name: "C:\\Windows\\System32\\nvidia-smi.exe"
        if name == "nvidia-smi"
        else None,
    )
    monkeypatch.setattr(setup_module.subprocess, "run", fake_run)

    script.install_dependencies()

    assert commands == [
        [
            "C:\\Windows\\System32\\nvidia-smi.exe",
            "--query-gpu=name",
            "--format=csv,noheader",
        ],
        [
            str(script.venv_python),
            "-m",
            "pip",
            "install",
            "--upgrade",
            "torch",
            "torchvision",
            "--index-url",
            cuda_index_url,
        ],
        [
            str(script.venv_python),
            "-c",
            "import torch\n"
            "if not torch.cuda.is_available():\n"
            "    raise SystemExit('CUDA is unavailable in the installed PyTorch runtime')\n"
            "print(torch.cuda.get_device_name(0))",
        ],
        [
            str(script.venv_python),
            "-m",
            "pip",
            "install",
            "-r",
            str(requirements),
        ],
    ]


def test_windows_setup_keeps_default_dependencies_without_nvidia_smi(
    monkeypatch, tmp_path, capsys
):
    setup_module = load_setup_module()
    script = setup_module.SetupScript()
    script.platform = "Windows"
    script.setup_path = tmp_path
    requirements = tmp_path / "backend" / "release_requirements.txt"
    requirements.parent.mkdir()
    requirements.touch()
    commands = []

    monkeypatch.setattr(setup_module.shutil, "which", lambda _name: None)
    monkeypatch.setattr(
        setup_module.subprocess,
        "run",
        lambda command, **kwargs: commands.append(command),
    )

    script.install_dependencies()

    assert commands == [
        [
            str(script.venv_python),
            "-m",
            "pip",
            "install",
            "-r",
            str(requirements),
        ]
    ]
    assert "nvidia-smi was not found" in capsys.readouterr().out


def test_non_windows_setup_keeps_default_pytorch_install(monkeypatch, tmp_path):
    setup_module = load_setup_module()
    script = setup_module.SetupScript()
    script.platform = "Linux"
    script.setup_path = tmp_path
    requirements = tmp_path / "backend" / "release_requirements.txt"
    requirements.parent.mkdir()
    requirements.touch()
    commands = []

    def unexpected_nvidia_probe(_name):
        pytest.fail("non-Windows setup must not probe for NVIDIA hardware")

    monkeypatch.setattr(setup_module.shutil, "which", unexpected_nvidia_probe)
    monkeypatch.setattr(
        setup_module.subprocess,
        "run",
        lambda command, **kwargs: commands.append(command),
    )

    script.install_dependencies()

    assert commands == [
        [
            str(script.venv_python),
            "-m",
            "pip",
            "install",
            "-r",
            str(requirements),
        ]
    ]
