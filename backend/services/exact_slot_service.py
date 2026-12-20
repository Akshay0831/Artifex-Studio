import base64
import io
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from PIL import Image, UnidentifiedImageError

from models.asset_pipeline_schemas import AssetSlotV1


class ExactSlotError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class ExactSlotResult:
    image_base64: str
    width: int
    height: int
    opaque_bounds: Optional[Tuple[int, int, int, int]]
    resized: bool


class ExactSlotService:
    def decode_image(self, image_base64: str) -> Image.Image:
        try:
            data = base64.b64decode(image_base64, validate=True)
            with Image.open(io.BytesIO(data)) as image:
                image.load()
                return image.copy()
        except (base64.binascii.Error, UnidentifiedImageError, OSError, ValueError) as error:
            raise ExactSlotError(
                "invalid_image",
                "Exact-slot candidate is not a valid image",
            ) from error

    def encode_image(self, image: Image.Image) -> str:
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        return base64.b64encode(buffer.getvalue()).decode("ascii")

    def process(
        self,
        image_base64: str,
        exact_slot: Dict[str, object],
        render_scale: int = 1,
    ) -> ExactSlotResult:
        try:
            slot = AssetSlotV1.model_validate(exact_slot)
        except Exception as error:
            raise ExactSlotError(
                "invalid_exact_slot",
                "Exact-slot definition is invalid",
            ) from error

        if isinstance(render_scale, bool) or not isinstance(render_scale, int):
            raise ExactSlotError(
                "invalid_render_scale",
                "Exact-slot render_scale must be an integer",
            )
        if render_scale < 1 or render_scale > 64:
            raise ExactSlotError(
                "invalid_render_scale",
                "Exact-slot render_scale must be between 1 and 64",
            )

        image = self.decode_image(image_base64)
        source_width, source_height = image.size
        exact_width = slot.width
        exact_height = slot.height
        resized = source_width != exact_width or source_height != exact_height
        if not resized:
            pass
        elif (
            source_width == exact_width * render_scale
            and source_height == exact_height * render_scale
        ):
            image = image.resize(
                (exact_width, exact_height),
                resample=Image.Resampling.NEAREST,
            )
        else:
            raise ExactSlotError(
                "dimension_mismatch",
                f"Exact-slot candidate must be {exact_width}x{exact_height} "
                f"or {exact_width * render_scale}x{exact_height * render_scale}; "
                f"received {source_width}x{source_height}",
            )

        if image.mode not in {"RGBA", "RGB"}:
            image = image.convert("RGBA")

        alpha = image.getchannel("A") if image.mode == "RGBA" else None
        if "alpha" in slot.required_channels and alpha is None:
            raise ExactSlotError(
                "missing_alpha_channel",
                "Exact-slot candidate is missing the required alpha channel",
            )
        if alpha is not None:
            alpha_histogram = alpha.histogram()
            alpha_values = {
                value
                for value, count in enumerate(alpha_histogram)
                if count > 0
            }
            if "alpha" in slot.required_channels:
                if not alpha_values.issubset({0, 255}):
                    raise ExactSlotError(
                        "alpha_encoding_mismatch",
                        "Exact-slot binary alpha requires 0/255 alpha values",
                    )

        if alpha is not None:
            bbox = alpha.getbbox()
        else:
            bbox = (0, 0, exact_width, exact_height)
        opaque_bounds = None
        if bbox is not None:
            opaque_bounds = (
                bbox[0],
                bbox[1],
                bbox[2] - 1,
                bbox[3] - 1,
            )
            allowed = slot.allowed_opaque_bounds
            if (
                opaque_bounds[0] < allowed.min_x
                or opaque_bounds[1] < allowed.min_y
                or opaque_bounds[2] >= allowed.max_x + 1
                or opaque_bounds[3] >= allowed.max_y + 1
            ):
                raise ExactSlotError(
                    "opaque_bounds_mismatch",
                    "Exact-slot opaque bounds exceed the authored bounds",
                )

        normalized = image.convert("RGBA")
        return ExactSlotResult(
            image_base64=self.encode_image(normalized),
            width=exact_width,
            height=exact_height,
            opaque_bounds=opaque_bounds,
            resized=resized,
        )


exact_slot_service = ExactSlotService()
