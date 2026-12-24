import numpy as np
import pytest
from PIL import Image

from services.channel_mask_service import ChannelMaskError, ChannelMaskService


def channel_profile(encoding="grayscale", width=16, height=16):
    channels = [
        {
            "channel_id": "channel.base_rgb",
            "role": "base_rgb",
            "encoding": "rgba",
            "width": width,
            "height": height,
            "range_min": 0,
            "range_max": 255,
            "required": True,
        }
    ]
    channels.extend(
        {
            "channel_id": f"channel.{role}",
            "role": role,
            "encoding": encoding,
            "width": width,
            "height": height,
            "range_min": 0,
            "range_max": 255,
            "required": True,
        }
        for role in ("primary", "secondary", "tertiary")
    )
    channels.append(
        {
            "channel_id": "channel.alpha",
            "role": "alpha",
            "encoding": "binary",
            "width": width,
            "height": height,
            "range_min": 0,
            "range_max": 255,
            "required": True,
        }
    )
    return {
        "schema_version": 1,
        "channel_profile_id": "channels.test",
        "channels": channels,
    }


def base_image():
    image = Image.new("RGBA", (16, 16), (128, 128, 128, 255))
    image.putpixel((0, 0), (0, 0, 0, 0))
    return image


def label_map():
    image = Image.new("L", (16, 16), 0)
    for role, label, box in (
        ("primary", 1, (1, 1, 4, 4)),
        ("secondary", 2, (5, 1, 8, 4)),
        ("tertiary", 3, (1, 5, 4, 8)),
    ):
        for y in range(box[1], box[3]):
            for x in range(box[0], box[2]):
                image.putpixel((x, y), label)
    return image


ROLE_LABELS = {"primary": 1, "secondary": 2, "tertiary": 3}
COLORS = {
    "primary": "#FF0000",
    "secondary": "#00FF00",
    "tertiary": "#0000FF",
}


def generated_masks(encoding="grayscale"):
    return ChannelMaskService().generate(
        base_image(),
        label_map(),
        ROLE_LABELS,
        channel_profile(encoding),
    )


def test_generates_separate_masks_from_an_authored_integer_label_map():
    masks = generated_masks()

    assert set(masks) == {"primary", "secondary", "tertiary"}
    assert all(mask.mode == "L" and mask.size == (16, 16) for mask in masks.values())
    assert masks["primary"].getpixel((1, 1)) == 255
    assert masks["primary"].getpixel((5, 1)) == 0
    assert masks["secondary"].getpixel((5, 1)) == 255
    assert masks["tertiary"].getpixel((1, 5)) == 255


def test_palette_label_map_uses_indices_not_palette_rgb_colors():
    labels = Image.new("P", (16, 16))
    palette = [0] * (256 * 3)
    palette[3:6] = [255, 0, 0]
    palette[6:9] = [0, 255, 0]
    palette[9:12] = [0, 0, 255]
    labels.putpalette(palette)
    for role, label, box in (
        ("primary", 1, (1, 1, 4, 4)),
        ("secondary", 2, (5, 1, 8, 4)),
        ("tertiary", 3, (1, 5, 4, 8)),
    ):
        for y in range(box[1], box[3]):
            for x in range(box[0], box[2]):
                labels.putpixel((x, y), label)

    masks = ChannelMaskService().generate(
        base_image(),
        labels,
        ROLE_LABELS,
        channel_profile(),
    )

    assert masks["primary"].getpixel((1, 1)) == 255
    assert masks["secondary"].getpixel((1, 1)) == 0
    assert masks["secondary"].getpixel((5, 1)) == 255


@pytest.mark.parametrize(
    ("encoding", "expected_mode"),
    [
        ("grayscale", "L"),
        ("binary", "L"),
        ("indexed", "P"),
        ("rgba", "RGBA"),
    ],
)
def test_generation_and_validation_support_declared_encodings(encoding, expected_mode):
    service = ChannelMaskService()
    profile = channel_profile(encoding)
    masks = service.generate(base_image(), label_map(), ROLE_LABELS, profile)

    assert all(mask.mode == expected_mode for mask in masks.values())
    service.validate(base_image(), masks, profile)


def test_recoloring_one_channel_does_not_change_other_pixels_or_alpha():
    service = ChannelMaskService()
    base = base_image()
    masks = service.generate(base, label_map(), ROLE_LABELS, channel_profile())
    recolored = service.recolor(base, masks, COLORS, channel_profile())
    changed_primary = service.recolor(
        base,
        masks,
        {**COLORS, "primary": "#000000"},
        channel_profile(),
    )

    first = np.asarray(recolored)
    second = np.asarray(changed_primary)
    primary = np.asarray(masks["primary"]) > 0

    assert np.any(np.any(first[primary, :3] != second[primary, :3], axis=1))
    assert np.array_equal(first[~primary, :3], second[~primary, :3])
    assert np.array_equal(first[:, :, 3], second[:, :, 3])


def test_rejects_non_integer_label_maps_instead_of_segmenting_the_base_image():
    rgb_labels = Image.new("RGB", (16, 16), (255, 0, 0))

    with pytest.raises(ChannelMaskError, match="L or P integer label map"):
        ChannelMaskService().generate(
            base_image(),
            rgb_labels,
            ROLE_LABELS,
            channel_profile(),
        )


def test_rejects_unknown_labels_and_transparent_pixel_labels():
    labels = label_map()
    labels.putpixel((10, 10), 4)
    with pytest.raises(ChannelMaskError, match="undeclared labels"):
        ChannelMaskService().generate(
            base_image(),
            labels,
            ROLE_LABELS,
            channel_profile(),
        )

    labels = label_map()
    labels.putpixel((0, 0), 1)
    with pytest.raises(ChannelMaskError, match="transparent base-image pixels"):
        ChannelMaskService().generate(
            base_image(),
            labels,
            ROLE_LABELS,
            channel_profile(),
        )


def test_rejects_duplicate_role_labels_and_values_outside_profile_range():
    with pytest.raises(ChannelMaskError, match="must be distinct"):
        ChannelMaskService().generate(
            base_image(),
            label_map(),
            {"primary": 1, "secondary": 1, "tertiary": 3},
            channel_profile(),
        )

    profile = channel_profile()
    profile["channels"][1]["range_max"] = 128
    with pytest.raises(ChannelMaskError, match="outside its declared range"):
        ChannelMaskService().validate(
            base_image(),
            generated_masks(),
            profile,
        )


def test_rejects_overlapping_masks_and_unrelated_rgb_values():
    service = ChannelMaskService()
    base = base_image()
    masks = service.generate(base, label_map(), ROLE_LABELS, channel_profile())
    masks["secondary"].putpixel((1, 1), 255)
    with pytest.raises(ChannelMaskError, match="must be disjoint"):
        service.validate(base, masks, channel_profile())

    rgba_masks = service.generate(base, label_map(), ROLE_LABELS, channel_profile("rgba"))
    rgba_masks["primary"].putpixel((1, 1), (255, 0, 0, 255))
    with pytest.raises(ChannelMaskError, match="opaque grayscale value"):
        service.validate(base, rgba_masks, channel_profile("rgba"))


def test_rejects_mask_coverage_outside_the_base_alpha():
    base = base_image()
    masks = ChannelMaskService().generate(
        base,
        label_map(),
        ROLE_LABELS,
        channel_profile(),
    )
    masks["primary"].putpixel((0, 0), 255)

    with pytest.raises(ChannelMaskError, match="transparent base-image pixels"):
        ChannelMaskService().validate(base, masks, channel_profile())


def test_rejects_masks_with_non_matching_dimensions():
    masks = generated_masks()
    masks["primary"] = Image.new("L", (15, 16), 0)

    with pytest.raises(ChannelMaskError, match="dimensions must match"):
        ChannelMaskService().validate(base_image(), masks, channel_profile())
