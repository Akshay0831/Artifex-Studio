import re
from typing import Any, Dict, Literal, Mapping, Tuple, Union

import numpy as np
from PIL import Image
from pydantic import ValidationError

from models.asset_pipeline_schemas import ChannelDefinition, ChannelProfileV1


ChannelRole = Literal["primary", "secondary", "tertiary"]
CHANNEL_ROLES = ("primary", "secondary", "tertiary")


class ChannelMaskError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class ChannelMaskService:
    def generate(
        self,
        base_image: Image.Image,
        label_map: Image.Image,
        role_labels: Mapping[ChannelRole, int],
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> Dict[ChannelRole, Image.Image]:
        profile, definitions = self._profile_and_definitions(channel_profile)
        self._validate_base_and_dimensions(base_image, profile)

        if not isinstance(label_map, Image.Image) or label_map.mode not in {"L", "P"}:
            raise ChannelMaskError(
                "invalid_label_map",
                "Channel labels must use an L or P integer label map",
            )
        if label_map.size != base_image.size:
            raise ChannelMaskError(
                "dimension_mismatch",
                "Channel label map dimensions must match the base image",
            )
        if not isinstance(role_labels, Mapping) or set(role_labels) != set(CHANNEL_ROLES):
            raise ChannelMaskError(
                "invalid_role_labels",
                "Label mapping must define primary, secondary, and tertiary roles",
            )
        labels_by_role = {}
        for role in CHANNEL_ROLES:
            label = role_labels[role]
            if isinstance(label, bool) or not isinstance(label, int) or not 1 <= label <= 255:
                raise ChannelMaskError(
                    "invalid_role_labels",
                    "Role labels must be distinct integers from 1 through 255",
                )
            labels_by_role[role] = label
        if len(set(labels_by_role.values())) != len(CHANNEL_ROLES):
            raise ChannelMaskError(
                "invalid_role_labels",
                "Primary, secondary, and tertiary labels must be distinct",
            )

        label_values = np.asarray(label_map)
        allowed_labels = {0, *labels_by_role.values()}
        unknown_labels = set(np.unique(label_values).tolist()) - allowed_labels
        if unknown_labels:
            raise ChannelMaskError(
                "unknown_label",
                f"Label map contains undeclared labels: {sorted(unknown_labels)}",
            )

        base_alpha = np.asarray(base_image.getchannel("A"))
        transparent_labels = (label_values != 0) & (base_alpha == 0)
        if np.any(transparent_labels):
            raise ChannelMaskError(
                "label_outside_alpha",
                "Channel labels cannot mark transparent base-image pixels",
            )

        masks = {}
        for role in CHANNEL_ROLES:
            definition = definitions[role]
            self._validate_mask_range(definition)
            values = np.where(
                label_values == labels_by_role[role],
                definition.range_max,
                definition.range_min,
            ).astype(np.uint8)
            masks[role] = self._encode_mask(values, definition.encoding)

        self.validate(base_image, masks, profile)
        return masks

    def validate(
        self,
        base_image: Image.Image,
        masks: Mapping[ChannelRole, Image.Image],
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> None:
        profile, definitions = self._profile_and_definitions(channel_profile)
        self._validate_base_and_dimensions(base_image, profile)
        if not isinstance(masks, Mapping) or set(masks) != set(CHANNEL_ROLES):
            raise ChannelMaskError(
                "missing_channel_mask",
                "Exactly one primary, secondary, and tertiary mask is required",
            )

        base_alpha = np.asarray(base_image.getchannel("A")) > 0
        occupied = np.zeros(base_alpha.shape, dtype=bool)
        for role in CHANNEL_ROLES:
            definition = definitions[role]
            self._validate_mask_range(definition)
            mask = masks[role]
            if not isinstance(mask, Image.Image) or mask.size != base_image.size:
                raise ChannelMaskError(
                    "dimension_mismatch",
                    f"The {role} mask dimensions must match the base image",
                )
            values = self._read_mask_values(mask, definition.encoding)
            minimum = definition.range_min
            maximum = definition.range_max
            if values.min() < minimum or values.max() > maximum:
                raise ChannelMaskError(
                    "channel_value_out_of_range",
                    f"The {role} mask contains values outside its declared range",
                )
            if definition.encoding == "binary" and not np.isin(
                values, (minimum, maximum)
            ).all():
                raise ChannelMaskError(
                    "invalid_binary_mask",
                    f"The {role} binary mask must contain only its range endpoints",
                )

            coverage = (
                (values.astype(np.int32) - minimum) * 255
                + (maximum - minimum) // 2
            ) // (maximum - minimum)
            active = coverage > 0
            if np.any(active & ~base_alpha):
                raise ChannelMaskError(
                    "mask_outside_alpha",
                    f"The {role} mask marks transparent base-image pixels",
                )
            if np.any(active & occupied):
                raise ChannelMaskError(
                    "overlapping_channel_masks",
                    "Primary, secondary, and tertiary masks must be disjoint",
                )
            occupied |= active

    def recolor(
        self,
        base_image: Image.Image,
        masks: Mapping[ChannelRole, Image.Image],
        colors: Mapping[ChannelRole, str],
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> Image.Image:
        self.validate(base_image, masks, channel_profile)
        if not isinstance(colors, Mapping) or set(colors) != set(CHANNEL_ROLES):
            raise ChannelMaskError(
                "invalid_channel_colors",
                "Colors must define primary, secondary, and tertiary roles",
            )
        parsed_colors = {}
        for role, value in colors.items():
            if not isinstance(value, str) or re.fullmatch(r"#[0-9A-Fa-f]{6}", value) is None:
                raise ChannelMaskError(
                    "invalid_channel_color",
                    f"The {role} color must be a #RRGGBB value",
                )
            parsed_colors[role] = np.asarray(
                [int(value[index:index + 2], 16) for index in (1, 3, 5)],
                dtype=np.uint32,
            )

        _, definitions = self._profile_and_definitions(channel_profile)
        source = np.asarray(base_image, dtype=np.uint32)
        source_rgb = source[:, :, :3]
        output_rgb = source_rgb.copy()
        for role in CHANNEL_ROLES:
            values = self._read_mask_values(masks[role], definitions[role].encoding)
            minimum = definitions[role].range_min
            maximum = definitions[role].range_max
            coverage = (
                (values.astype(np.int32) - minimum) * 255
                + (maximum - minimum) // 2
            ) // (maximum - minimum)
            if not np.any(coverage):
                continue

            luminance = (
                source_rgb[:, :, 0] * 54
                + source_rgb[:, :, 1] * 183
                + source_rgb[:, :, 2] * 19
                + 128
            ) >> 8
            dyed_rgb = (
                parsed_colors[role][None, None, :] * luminance[:, :, None] + 127
            ) // 255
            output_rgb = (
                output_rgb * (255 - coverage[:, :, None])
                + dyed_rgb * coverage[:, :, None]
                + 127
            ) // 255

        output = np.dstack((output_rgb.astype(np.uint8), source[:, :, 3].astype(np.uint8)))
        return Image.fromarray(output)

    @staticmethod
    def _profile_and_definitions(
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> Tuple[ChannelProfileV1, Dict[str, ChannelDefinition]]:
        try:
            profile = ChannelProfileV1.model_validate(channel_profile)
        except ValidationError as error:
            raise ChannelMaskError(
                "invalid_channel_profile",
                "Channel profile is invalid",
            ) from error
        return profile, {channel.role: channel for channel in profile.channels}

    @staticmethod
    def _validate_base_and_dimensions(
        base_image: Image.Image,
        profile: ChannelProfileV1,
    ) -> None:
        if not isinstance(base_image, Image.Image) or base_image.mode != "RGBA":
            raise ChannelMaskError(
                "missing_base_alpha",
                "Base image must be RGBA so mask coverage can respect its alpha",
            )
        for definition in profile.channels:
            if (definition.width, definition.height) != base_image.size:
                raise ChannelMaskError(
                    "dimension_mismatch",
                    f"Channel '{definition.channel_id}' dimensions must match the base image",
                )

    @staticmethod
    def _validate_mask_range(definition: ChannelDefinition) -> None:
        if definition.range_max <= definition.range_min:
            raise ChannelMaskError(
                "invalid_channel_range",
                f"Channel '{definition.channel_id}' must declare a non-empty value range",
            )
        if definition.range_min < 0 or definition.range_max > 255:
            raise ChannelMaskError(
                "unsupported_channel_range",
                f"Channel '{definition.channel_id}' must use an 8-bit range",
            )

    @staticmethod
    def _encode_mask(values: np.ndarray, encoding: str) -> Image.Image:
        if encoding in {"grayscale", "binary"}:
            return Image.fromarray(values)
        if encoding == "indexed":
            image = Image.new("P", (values.shape[1], values.shape[0]))
            image.putdata(values.reshape(-1).tolist())
            image.putpalette(
                [value for value in range(256) for _ in range(3)]
            )
            return image
        if encoding == "rgba":
            rgba = np.empty((values.shape[0], values.shape[1], 4), dtype=np.uint8)
            rgba[:, :, :3] = values[:, :, None]
            rgba[:, :, 3] = 255
            return Image.fromarray(rgba)
        raise ChannelMaskError(
            "unsupported_channel_encoding",
            f"Unsupported channel-mask encoding: {encoding}",
        )

    @staticmethod
    def _read_mask_values(mask: Image.Image, encoding: str) -> np.ndarray:
        if encoding == "grayscale":
            if mask.mode != "L":
                raise ChannelMaskError(
                    "channel_encoding_mismatch",
                    "Grayscale masks must use the L image mode",
                )
            return np.asarray(mask)

        if encoding == "binary":
            if mask.mode != "L":
                raise ChannelMaskError(
                    "channel_encoding_mismatch",
                    "Binary masks must use the L image mode",
                )
            return np.asarray(mask)

        if encoding == "indexed":
            if mask.mode != "P":
                raise ChannelMaskError(
                    "channel_encoding_mismatch",
                    "Indexed masks must use the P image mode",
                )
            values = np.asarray(mask)
            palette = mask.getpalette()
            if palette is None:
                raise ChannelMaskError(
                    "channel_encoding_mismatch",
                    "Indexed masks must declare a grayscale palette",
                )
            for index in np.unique(values).tolist():
                offset = int(index) * 3
                if (
                    offset + 2 >= len(palette)
                    or palette[offset] != index
                    or palette[offset + 1] != index
                    or palette[offset + 2] != index
                ):
                    raise ChannelMaskError(
                        "unrelated_rgb_data",
                        "Indexed masks must use the identity grayscale palette",
                    )
            return values

        if encoding == "rgba":
            if mask.mode != "RGBA":
                raise ChannelMaskError(
                    "channel_encoding_mismatch",
                    "RGBA masks must use the RGBA image mode",
                )
            rgba = np.asarray(mask)
            if (
                not np.array_equal(rgba[:, :, 0], rgba[:, :, 1])
                or not np.array_equal(rgba[:, :, 0], rgba[:, :, 2])
                or not np.all(rgba[:, :, 3] == 255)
            ):
                raise ChannelMaskError(
                    "unrelated_rgb_data",
                    "RGBA masks must store one opaque grayscale value in RGB",
                )
            return rgba[:, :, 0]

        raise ChannelMaskError(
            "unsupported_channel_encoding",
            f"Unsupported channel-mask encoding: {encoding}",
        )


channel_mask_service = ChannelMaskService()
