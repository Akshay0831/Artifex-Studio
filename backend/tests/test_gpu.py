from types import SimpleNamespace
from unittest.mock import Mock

from utils import gpu


def _configure_cuda(monkeypatch):
    monkeypatch.setattr(gpu.torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(gpu.torch.cuda, "current_device", lambda: 0)
    monkeypatch.setattr(
        gpu.torch.cuda,
        "get_device_properties",
        lambda _device: SimpleNamespace(
            total_memory=12_287 * 1024 * 1024,
            uuid="0f19c44c-ac9f-e618-7e44-137428d0a0ef",
        ),
    )
    monkeypatch.setattr(gpu.torch.cuda, "memory_allocated", lambda _device: 0)
    monkeypatch.setattr(gpu.torch.cuda, "memory_reserved", lambda _device: 0)


def test_cuda_vram_reports_device_wide_memory_from_nvidia_smi(monkeypatch):
    _configure_cuda(monkeypatch)
    run = Mock(return_value=SimpleNamespace(stdout="12288, 7933, 4178\n"))
    monkeypatch.setattr(gpu.subprocess, "run", run)

    result = gpu.get_vram_info()

    assert result is not None
    assert result["memory_scope"] == "device"
    assert result["total_mb"] == 12288
    assert result["used_mb"] == 7933
    assert result["free_mb"] == 4178
    assert "--id=GPU-0f19c44c-ac9f-e618-7e44-137428d0a0ef" in run.call_args.args[0]


def test_cuda_vram_marks_process_local_fallback(monkeypatch):
    _configure_cuda(monkeypatch)
    monkeypatch.setattr(
        gpu.subprocess,
        "run",
        Mock(side_effect=FileNotFoundError("nvidia-smi")),
    )

    result = gpu.get_vram_info()

    assert result is not None
    assert result["memory_scope"] == "process"
    assert result["free_mb"] == 12287
