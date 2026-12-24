import base64
import io

import pytest
from PIL import Image

from services.exact_slot_service import ExactSlotError, ExactSlotService


def exact_slot():
    return {
        "slot_id": "slot.head",
        "part_id": "part.head",
        "bone_id": "head",
        "width": 128,
        "height": 128,
        "anchor": {"x": 64, "y": 64},
        "allowed_opaque_bounds": {
            "min_x": 16,
            "min_y": 16,
            "max_x": 111,
            "max_y": 111,
        },
        "required_channels": ["base_rgb", "alpha"],
        "prompt": "head sprite",
        "candidate_count": 1,
        "retry_count": 0,
        "validation_rules": ["exact_slot", "alpha_bounds"],
    }


def encode_rgba(width, height, alpha=255, visible_box=None):
    image = Image.new("RGBA", (width, height), (40, 80, 120, 0))
    if visible_box is not None:
        pixels_alpha = Image.new("L", image.size, 0)
        alpha_pixel = Image.new("L", (visible_box[2] - visible_box[0], visible_box[3] - visible_box[1]), alpha)
        pixels_alpha.paste(alpha_pixel, visible_box[:2])
        image.putalpha(pixels_alpha)
    else:
        image = Image.new("RGBA", (width, height), (40, 80, 120, alpha))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def test_exact_slot_resizes_high_density_candidate_nearest_neighbour():
    result = ExactSlotService().process(
        encode_rgba(256, 256, alpha=255, visible_box=(32, 32, 224, 224)),
        exact_slot(),
        render_scale=2,
    )

    assert result.width == 128
    assert result.height == 128
    assert result.resized is True
    assert result.opaque_bounds == (16, 16, 111, 111)


def test_exact_slot_rejects_dimension_mismatch():
    with pytest.raises(ExactSlotError, match="received 96x96"):
        ExactSlotService().process(
            encode_rgba(96, 96),
            exact_slot(),
            render_scale=1,
        )


def test_exact_slot_rejects_partial_alpha_encoding():
    with pytest.raises(ExactSlotError, match="0/255"):
        ExactSlotService().process(
            encode_rgba(128, 128, alpha=128),
            exact_slot(),
            render_scale=1,
        )


def test_exact_slot_rejects_missing_alpha_channel():
    buffer = io.BytesIO()
    Image.new("RGB", (128, 128), (40, 80, 120)).save(buffer, format="PNG")
    image_base64 = base64.b64encode(buffer.getvalue()).decode("ascii")

    with pytest.raises(ExactSlotError, match="required alpha"):
        ExactSlotService().process(
            image_base64,
            exact_slot(),
            render_scale=1,
        )
