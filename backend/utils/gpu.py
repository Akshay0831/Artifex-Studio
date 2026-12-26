import torch
import logging
import os
import subprocess

logger = logging.getLogger("studio.backend.utils.gpu")


def _get_device_wide_cuda_memory(device_uuid):
    selector = str(device_uuid)
    if not selector.startswith(("GPU-", "MIG-")):
        selector = f"GPU-{selector}"
    try:
        result = subprocess.run(
            [
                "nvidia-smi",
                f"--id={selector}",
                "--query-gpu=memory.total,memory.used,memory.free",
                "--format=csv,noheader,nounits",
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=2,
        )
        values = [int(value.strip()) for value in result.stdout.strip().split(",")]
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        logger.debug(
            "Device-wide CUDA memory query unavailable (%s)",
            type(error).__name__,
        )
        return None

    if len(values) != 3 or min(values) < 0:
        logger.warning("nvidia-smi returned an invalid GPU memory response")
        return None
    return tuple(values)


def get_vram_info():
    """Returns VRAM usage information if a supported GPU is available."""
    if torch.cuda.is_available():
        try:
            device = torch.cuda.current_device()
            properties = torch.cuda.get_device_properties(device)
            allocated_memory = torch.cuda.memory_allocated(device)
            reserved_memory = torch.cuda.memory_reserved(device)
            device_memory = _get_device_wide_cuda_memory(properties.uuid)
            if device_memory is None:
                total_memory = properties.total_memory
                used_memory = reserved_memory
                free_memory = max(0, total_memory - reserved_memory)
                memory_scope = "process"
            else:
                total_memory, used_memory, free_memory = (
                    value * 1024 * 1024 for value in device_memory
                )
                memory_scope = "device"

            return {
                "total_mb": total_memory // (1024 * 1024),
                "allocated_mb": allocated_memory // (1024 * 1024),
                "reserved_mb": reserved_memory // (1024 * 1024),
                "used_mb": used_memory // (1024 * 1024),
                "free_mb": free_memory // (1024 * 1024),
                "memory_scope": memory_scope,
                "device_type": "cuda"
            }
        except Exception as e:
            logger.error(f"Failed to get CUDA VRAM info: {e}")
            return None
            
    if torch.backends.mps.is_available():
        # MPS doesn't provide direct memory stats via torch yet in a stable way
        # We can try to use 'system_profiler' on macOS for a rough estimate if needed
        return {
            "total_mb": 0, # Unknown without system tools
            "allocated_mb": 0,
            "reserved_mb": 0,
            "free_mb": 4000, # Assume 4GB free as a safe default for MPS for now
            "device_type": "mps"
        }
        
    return {
        "total_mb": 0,
        "allocated_mb": 0,
        "reserved_mb": 0,
        "free_mb": 0,
        "device_type": "cpu"
    }
