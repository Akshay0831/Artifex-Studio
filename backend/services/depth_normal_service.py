import math
from typing import Any, Dict, Tuple, Union

import numpy as np
from PIL import Image
from pydantic import ValidationError

from models.asset_pipeline_schemas import ChannelDefinition, ChannelProfileV1


class DepthNormalError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class DepthNormalService:
    def generate_depth(
        self,
        base_image: Image.Image,
        authored_depth: Image.Image,
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> Image.Image:
        profile, channels = self._profile_and_channels(channel_profile)
        depth_channel = self._required_channel(profile, channels, "depth")
        self._validate_base(base_image, profile)
        self._validate_dimensions(authored_depth, base_image.size, "Authored depth")
        source_values, source_max = self._read_authored_depth(authored_depth)

        metadata = profile.depth_map_metadata
        if metadata is None:
            raise DepthNormalError(
                "missing_depth_metadata",
                "Depth map requires near/far and inversion metadata",
            )
        self._validate_depth_definition(depth_channel)
        if source_values.min() < 0 or source_values.max() > source_max:
            raise DepthNormalError(
                "depth_value_out_of_range",
                "Authored depth values exceed the source encoding range",
            )

        normalized = source_values.astype(np.float64) / source_max
        if metadata.invert_source:
            normalized = 1.0 - normalized
        depth_values = np.rint(
            metadata.near_value
            + normalized * (metadata.far_value - metadata.near_value)
        ).astype(np.uint32)
        base_alpha = np.asarray(base_image.getchannel("A"))
        depth_values[base_alpha == 0] = metadata.far_value

        if depth_channel.range_max <= 255:
            result = Image.fromarray(depth_values.astype(np.uint8))
        else:
            result = Image.fromarray(depth_values.astype(np.uint16))
        self.validate_depth(base_image, result, profile)
        return result

    def validate_depth(
        self,
        base_image: Image.Image,
        depth_image: Image.Image,
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> None:
        profile, channels = self._profile_and_channels(channel_profile)
        depth_channel = self._required_channel(profile, channels, "depth")
        self._validate_base(base_image, profile)
        self._validate_dimensions(depth_image, base_image.size, "Depth")
        self._validate_depth_definition(depth_channel)
        values = self._read_depth_image(depth_image, depth_channel)
        metadata = profile.depth_map_metadata
        if metadata is None:
            raise DepthNormalError(
                "missing_depth_metadata",
                "Depth map requires near/far and inversion metadata",
            )

        if (
            values.min() < depth_channel.range_min
            or values.max() > depth_channel.range_max
        ):
            raise DepthNormalError(
                "depth_value_out_of_range",
                "Depth image contains values outside the declared channel range",
            )
        depth_low = min(metadata.near_value, metadata.far_value)
        depth_high = max(metadata.near_value, metadata.far_value)
        if values.min() < depth_low or values.max() > depth_high:
            raise DepthNormalError(
                "depth_value_out_of_range",
                "Depth image contains values outside its declared near/far interval",
            )

        transparent = np.asarray(base_image.getchannel("A")) == 0
        if np.any(values[transparent] != metadata.far_value):
            raise DepthNormalError(
                "depth_outside_alpha",
                "Transparent base-image pixels must use the declared far value",
            )

    def generate_normal_from_depth(
        self,
        base_image: Image.Image,
        depth_image: Image.Image,
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
        strength: float = 1.0,
    ) -> Image.Image:
        profile, channels = self._profile_and_channels(channel_profile)
        normal_channel = self._required_channel(profile, channels, "normal")
        self._validate_base(base_image, profile)
        self._validate_normal_definition(normal_channel)
        self.validate_depth(base_image, depth_image, profile)
        if (
            isinstance(strength, bool)
            or not isinstance(strength, (int, float))
            or not math.isfinite(strength)
            or strength < 0
            or strength > 256
        ):
            raise DepthNormalError(
                "invalid_normal_strength",
                "Normal strength must be finite and between 0 and 256",
            )

        depth_channel = channels["depth"]
        depth_values = self._read_depth_image(depth_image, depth_channel)
        metadata = profile.depth_map_metadata
        if metadata is None:
            raise DepthNormalError(
                "missing_depth_metadata",
                "Depth map requires near/far and inversion metadata",
            )
        depth_span = metadata.far_value - metadata.near_value
        surface_height = 1.0 - (
            (depth_values.astype(np.float64) - metadata.near_value) / depth_span
        )
        visible = np.asarray(base_image.getchannel("A")) > 0

        left = np.concatenate((surface_height[:, :1], surface_height[:, :-1]), axis=1)
        right = np.concatenate((surface_height[:, 1:], surface_height[:, -1:]), axis=1)
        above = np.concatenate((surface_height[:1, :], surface_height[:-1, :]), axis=0)
        below = np.concatenate((surface_height[1:, :], surface_height[-1:, :]), axis=0)
        left_visible = np.concatenate((visible[:, :1], visible[:, :-1]), axis=1)
        right_visible = np.concatenate((visible[:, 1:], visible[:, -1:]), axis=1)
        above_visible = np.concatenate((visible[:1, :], visible[:-1, :]), axis=0)
        below_visible = np.concatenate((visible[1:, :], visible[-1:, :]), axis=0)
        left = np.where(left_visible, left, surface_height)
        right = np.where(right_visible, right, surface_height)
        above = np.where(above_visible, above, surface_height)
        below = np.where(below_visible, below, surface_height)

        gradient_x = (right - left) * 0.5
        gradient_down = (below - above) * 0.5
        vectors = np.stack(
            (
                -gradient_x * strength,
                gradient_down * strength,
                np.ones(surface_height.shape, dtype=np.float64),
            ),
            axis=-1,
        )
        vectors /= np.linalg.norm(vectors, axis=-1, keepdims=True)
        vectors[~visible] = (0.0, 0.0, 1.0)
        encoded = np.rint((vectors + 1.0) * 127.5).clip(0, 255).astype(np.uint8)
        normal_pixels = np.empty(
            (base_image.height, base_image.width, 4),
            dtype=np.uint8,
        )
        normal_pixels[:, :, :3] = encoded
        normal_pixels[:, :, 3] = 255
        result = Image.fromarray(normal_pixels)
        self.validate_normal(base_image, result, profile)
        return result

    def validate_normal(
        self,
        base_image: Image.Image,
        normal_image: Image.Image,
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> None:
        profile, channels = self._profile_and_channels(channel_profile)
        normal_channel = self._required_channel(profile, channels, "normal")
        self._validate_base(base_image, profile)
        self._validate_normal_definition(normal_channel)
        self._validate_dimensions(normal_image, base_image.size, "Normal")
        if normal_image.mode != "RGBA":
            raise DepthNormalError(
                "normal_encoding_mismatch",
                "Normal maps must use RGBA UNORM8 encoding",
            )

        pixels = np.asarray(normal_image)
        if not np.all(pixels[:, :, 3] == 255):
            raise DepthNormalError(
                "normal_alpha_mismatch",
                "Normal-map alpha must remain opaque; base alpha is separate",
            )
        vectors = pixels[:, :, :3].astype(np.float64) / 127.5 - 1.0
        lengths = np.linalg.norm(vectors, axis=-1)
        if np.any(lengths < 0.95) or np.any(lengths > 1.05):
            raise DepthNormalError(
                "normal_vector_out_of_range",
                "Normal-map vectors must be unit length within UNORM8 tolerance",
            )

        transparent = np.asarray(base_image.getchannel("A")) == 0
        expected_flat = np.array((128, 128, 255), dtype=np.uint8)
        if np.any(np.any(pixels[transparent, :3] != expected_flat, axis=1)):
            raise DepthNormalError(
                "normal_outside_alpha",
                "Transparent base-image pixels must use the canonical flat normal",
            )

    @staticmethod
    def _profile_and_channels(
        channel_profile: Union[ChannelProfileV1, Dict[str, Any]],
    ) -> Tuple[ChannelProfileV1, Dict[str, ChannelDefinition]]:
        try:
            profile = ChannelProfileV1.model_validate(channel_profile)
        except ValidationError as error:
            raise DepthNormalError(
                "invalid_channel_profile",
                "Channel profile is invalid",
            ) from error
        return profile, {channel.role: channel for channel in profile.channels}

    @staticmethod
    def _required_channel(
        profile: ChannelProfileV1,
        channels: Dict[str, ChannelDefinition],
        role: str,
    ) -> ChannelDefinition:
        channel = channels.get(role)
        if channel is None:
            raise DepthNormalError(
                f"missing_{role}_channel",
                f"Channel profile does not declare a {role} channel",
            )
        if role == "depth" and profile.depth_map_metadata is None:
            raise DepthNormalError(
                "missing_depth_metadata",
                "Depth map requires near/far and inversion metadata",
            )
        if role == "normal" and profile.normal_map_metadata is None:
            raise DepthNormalError(
                "missing_normal_metadata",
                "Normal map requires its coordinate and encoding metadata",
            )
        return channel

    @staticmethod
    def _validate_base(
        base_image: Image.Image,
        profile: ChannelProfileV1,
    ) -> None:
        if not isinstance(base_image, Image.Image) or base_image.mode != "RGBA":
            raise DepthNormalError(
                "missing_base_alpha",
                "Base image must be RGBA so surface channels can respect its alpha",
            )
        for channel in profile.channels:
            if (channel.width, channel.height) != base_image.size:
                raise DepthNormalError(
                    "dimension_mismatch",
                    f"Channel '{channel.channel_id}' dimensions must match the base image",
                )

    @staticmethod
    def _validate_dimensions(
        image: Image.Image,
        expected: Tuple[int, int],
        label: str,
    ) -> None:
        if not isinstance(image, Image.Image) or image.size != expected:
            raise DepthNormalError(
                "dimension_mismatch",
                f"{label} dimensions must match the base image",
            )

    @staticmethod
    def _validate_depth_definition(channel: ChannelDefinition) -> None:
        if channel.encoding != "grayscale":
            raise DepthNormalError(
                "depth_encoding_mismatch",
                "Depth channels must use grayscale encoding",
            )
        if channel.range_min == channel.range_max:
            raise DepthNormalError(
                "invalid_channel_range",
                "Depth channels must declare a non-empty value range",
            )

    @staticmethod
    def _validate_normal_definition(channel: ChannelDefinition) -> None:
        if (
            channel.encoding != "rgba"
            or channel.range_min != 0
            or channel.range_max != 255
        ):
            raise DepthNormalError(
                "normal_encoding_mismatch",
                "Normal channels require RGBA UNORM8 with range 0..255",
            )

    @staticmethod
    def _read_authored_depth(
        authored_depth: Image.Image,
    ) -> Tuple[np.ndarray, int]:
        if authored_depth.mode == "L":
            return np.asarray(authored_depth), 255
        if authored_depth.mode in {"I;16", "I;16L", "I;16B", "I"}:
            values = np.asarray(authored_depth)
            if values.min() < 0 or values.max() > 65535:
                raise DepthNormalError(
                    "depth_value_out_of_range",
                    "16-bit authored depth values must be between 0 and 65535",
                )
            return values, 65535
        raise DepthNormalError(
            "depth_encoding_mismatch",
            "Authored depth must be an L or 16-bit grayscale image",
        )

    @staticmethod
    def _read_depth_image(
        depth_image: Image.Image,
        channel: ChannelDefinition,
    ) -> np.ndarray:
        if channel.range_max <= 255:
            if depth_image.mode != "L":
                raise DepthNormalError(
                    "depth_encoding_mismatch",
                    "8-bit depth channels must use L image mode",
                )
        elif depth_image.mode not in {"I;16", "I;16L", "I;16B", "I"}:
            raise DepthNormalError(
                "depth_encoding_mismatch",
                "16-bit depth channels must use 16-bit grayscale image mode",
            )
        values = np.asarray(depth_image)
        if values.min() < 0 or values.max() > 65535:
            raise DepthNormalError(
                "depth_value_out_of_range",
                "Depth image values must be between 0 and 65535",
            )
        return values


depth_normal_service = DepthNormalService()
