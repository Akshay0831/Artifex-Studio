import numpy as np
import pytest
from PIL import Image
from pydantic import ValidationError

from models.asset_pipeline_schemas import ChannelProfileV1
from services.depth_normal_service import DepthNormalError, DepthNormalService


def channel_profile(
    depth_max=255,
    near_value=0,
    far_value=None,
    invert_source=False,
    include_depth=True,
    include_normal=True,
):
    far_value = depth_max if far_value is None else far_value
    channels = [
        {
            "channel_id": "channel.base_rgb",
            "role": "base_rgb",
            "encoding": "rgba",
            "width": 16,
            "height": 16,
            "range_min": 0,
            "range_max": 255,
            "required": True,
        },
        *[
            {
                "channel_id": f"channel.{role}",
                "role": role,
                "encoding": "grayscale",
                "width": 16,
                "height": 16,
                "range_min": 0,
                "range_max": 255,
                "required": True,
            }
            for role in ("primary", "secondary", "tertiary")
        ],
        {
            "channel_id": "channel.alpha",
            "role": "alpha",
            "encoding": "binary",
            "width": 16,
            "height": 16,
            "range_min": 0,
            "range_max": 255,
            "required": True,
        },
    ]
    profile = {
        "schema_version": 1,
        "channel_profile_id": "channels.surface",
        "channels": channels,
    }
    if include_depth:
        profile["channels"].append(
            {
                "channel_id": "channel.depth",
                "role": "depth",
                "encoding": "grayscale",
                "width": 16,
                "height": 16,
                "range_min": 0,
                "range_max": depth_max,
                "required": False,
            }
        )
        profile["depth_map_metadata"] = {
            "schema_version": 1,
            "near_value": near_value,
            "far_value": far_value,
            "invert_source": invert_source,
        }
    if include_normal:
        profile["channels"].append(
            {
                "channel_id": "channel.normal",
                "role": "normal",
                "encoding": "rgba",
                "width": 16,
                "height": 16,
                "range_min": 0,
                "range_max": 255,
                "required": False,
            }
        )
        profile["normal_map_metadata"] = {
            "schema_version": 1,
            "coordinate_space": "image_tangent",
            "x_positive": "right",
            "y_positive": "up",
            "z_positive": "toward_viewer",
            "channel_order": "rgb_xyz",
            "value_encoding": "unorm8",
        }
    return profile


def base_image():
    image = Image.new("RGBA", (16, 16), (90, 90, 90, 255))
    image.putpixel((0, 0), (0, 0, 0, 0))
    return image


def depth_ramp_8bit():
    values = np.tile(np.linspace(0, 255, 16, dtype=np.uint8), (16, 1))
    return Image.fromarray(values)


def test_generate_depth_maps_authored_grayscale_to_declared_near_far_values():
    profile = channel_profile()
    result = DepthNormalService().generate_depth(
        base_image(),
        depth_ramp_8bit(),
        profile,
    )
    values = np.asarray(result)

    assert result.mode == "L"
    assert result.size == (16, 16)
    assert values[1, 0] == 0
    assert values[1, 15] == 255
    assert values[0, 0] == 255
    DepthNormalService().validate_depth(base_image(), result, profile)


def test_depth_inversion_and_reversed_near_far_are_explicit():
    profile = channel_profile(
        near_value=200,
        far_value=20,
        invert_source=True,
    )
    result = DepthNormalService().generate_depth(
        base_image(),
        depth_ramp_8bit(),
        profile,
    )
    values = np.asarray(result)

    assert values[1, 0] == 20
    assert values[1, 15] == 200
    assert values[0, 0] == 20


def test_generate_depth_preserves_16bit_values_and_uses_16bit_output():
    source_values = np.tile(
        np.linspace(0, 65535, 16, dtype=np.uint16),
        (16, 1),
    )
    source = Image.fromarray(source_values)
    profile = channel_profile(depth_max=65535)

    result = DepthNormalService().generate_depth(base_image(), source, profile)
    values = np.asarray(result)

    assert result.mode in {"I;16", "I;16L", "I;16B"}
    assert values.dtype == np.uint16
    assert values[1, 0] == 0
    assert values[1, 15] == 65535
    assert values[0, 0] == 65535


def test_rejects_authored_depth_values_outside_the_16bit_range():
    source = Image.fromarray(np.full((16, 16), 65536, dtype=np.int32))

    with pytest.raises(DepthNormalError, match="between 0 and 65535"):
        DepthNormalService().generate_depth(
            base_image(),
            source,
            channel_profile(depth_max=65535),
        )


def test_rejects_rgb_depth_sources_and_dimension_mismatches():
    service = DepthNormalService()
    profile = channel_profile()

    with pytest.raises(DepthNormalError, match="L or 16-bit grayscale"):
        service.generate_depth(
            base_image(),
            Image.new("RGB", (16, 16), (0, 0, 0)),
            profile,
        )

    with pytest.raises(DepthNormalError, match="dimensions must match"):
        service.generate_depth(
            base_image(),
            Image.new("L", (15, 16), 0),
            profile,
        )


def test_depth_validation_checks_range_and_transparent_background_value():
    service = DepthNormalService()
    profile = channel_profile(far_value=200)
    depth = Image.new("L", (16, 16), 100)
    depth.putpixel((0, 0), 200)
    service.validate_depth(base_image(), depth, profile)

    depth.putpixel((0, 0), 100)
    with pytest.raises(DepthNormalError, match="Transparent base-image pixels"):
        service.validate_depth(base_image(), depth, profile)

    depth.putpixel((0, 0), 200)
    depth.putpixel((1, 1), 201)
    with pytest.raises(DepthNormalError, match="near/far interval"):
        service.validate_depth(base_image(), depth, profile)


def test_schema_requires_depth_and_normal_conventions_for_declared_channels():
    missing_depth_metadata = channel_profile()
    del missing_depth_metadata["depth_map_metadata"]
    with pytest.raises(ValidationError, match="depth_map_metadata"):
        ChannelProfileV1.model_validate(missing_depth_metadata)

    missing_normal_metadata = channel_profile()
    del missing_normal_metadata["normal_map_metadata"]
    with pytest.raises(ValidationError, match="normal_map_metadata"):
        ChannelProfileV1.model_validate(missing_normal_metadata)

    invalid_normal_convention = channel_profile()
    invalid_normal_convention["normal_map_metadata"]["y_positive"] = "down"
    with pytest.raises(ValidationError, match="y_positive"):
        ChannelProfileV1.model_validate(invalid_normal_convention)


def test_generate_normals_uses_declared_image_tangent_axes_and_keeps_alpha_separate():
    service = DepthNormalService()
    profile = channel_profile()
    depth = service.generate_depth(base_image(), depth_ramp_8bit(), profile)
    normal = service.generate_normal_from_depth(
        base_image(),
        depth,
        profile,
        strength=8.0,
    )
    pixels = np.asarray(normal)

    assert normal.mode == "RGBA"
    assert normal.size == (16, 16)
    assert pixels[8, 8, 0] > 128
    assert pixels[8, 8, 1] == 128
    assert pixels[8, 8, 2] < 255
    assert pixels[0, 0].tolist() == [128, 128, 255, 255]
    service.validate_normal(base_image(), normal, profile)


def test_normal_validation_rejects_non_unit_vectors_and_embedded_alpha():
    service = DepthNormalService()
    profile = channel_profile()

    with pytest.raises(DepthNormalError, match="unit length"):
        service.validate_normal(
            base_image(),
            Image.new("RGBA", (16, 16), (0, 0, 0, 255)),
            profile,
        )

    with pytest.raises(DepthNormalError, match="must remain opaque"):
        service.validate_normal(
            base_image(),
            Image.new("RGBA", (16, 16), (128, 128, 255, 0)),
            profile,
        )


@pytest.mark.parametrize("strength", [-1.0, float("inf"), float("nan"), True, 257.0])
def test_normal_generation_rejects_invalid_strength(strength):
    service = DepthNormalService()
    profile = channel_profile()
    depth = service.generate_depth(base_image(), depth_ramp_8bit(), profile)

    with pytest.raises(DepthNormalError, match="finite and between 0 and 256"):
        service.generate_normal_from_depth(
            base_image(),
            depth,
            profile,
            strength=strength,
        )
