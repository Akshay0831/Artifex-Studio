from typing import Annotated, Dict, List, Literal, Optional

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    StrictStr,
    model_validator,
)


StableId = Annotated[
    str,
    Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$"),
]
Sha256 = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
HexColor = Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]


def validate_pack_path(value: str) -> str:
    if value.startswith("/") or "\\" in value or ".." in value.split("/"):
        raise ValueError("Pack paths must be relative and cannot contain '..'")
    return value


PackPath = Annotated[
    str,
    Field(
        min_length=1,
        max_length=512,
        pattern=r"^[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$",
    ),
    AfterValidator(validate_pack_path),
]
ApiContractVersion = Annotated[
    str,
    Field(pattern=r"^\d+\.\d+\.\d+$"),
]


class StrictSchema(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        strict=True,
        str_strip_whitespace=True,
        validate_assignment=True,
    )


class PixelGrid(StrictSchema):
    native_width: StrictInt = Field(ge=16, le=1024)
    native_height: StrictInt = Field(ge=16, le=1024)
    pixel_size: StrictInt = Field(ge=1, le=64)
    render_scale: StrictInt = Field(ge=1, le=64)


class PixelAnchor(StrictSchema):
    x: StrictInt = Field(ge=0)
    y: StrictInt = Field(ge=0)


class PixelBounds(StrictSchema):
    min_x: StrictInt = Field(ge=0)
    min_y: StrictInt = Field(ge=0)
    max_x: StrictInt = Field(ge=0)
    max_y: StrictInt = Field(ge=0)

    @model_validator(mode="after")
    def validate_bounds(self):
        if self.max_x < self.min_x or self.max_y < self.min_y:
            raise ValueError("Opaque bounds require max >= min")
        return self


class AdapterReference(StrictSchema):
    adapter_id: StableId
    adapter_hash: Sha256
    strength: StrictFloat = Field(ge=0.0, le=2.0)


class PalettePolicy(StrictSchema):
    palette_id: StableId
    max_colors: StrictInt = Field(ge=1, le=256)
    dither: bool
    preserve_alpha: bool


class AlphaPolicy(StrictSchema):
    mode: Literal["binary", "preserve", "discard"]


class SeedPolicy(StrictSchema):
    mode: Literal["fixed", "random", "derived"]
    fixed_seed: Optional[StrictInt] = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_seed(self):
        if self.mode == "fixed" and self.fixed_seed is None:
            raise ValueError("Fixed seed policy requires fixed_seed")
        if self.mode != "fixed" and self.fixed_seed is not None:
            raise ValueError("Only fixed seed policy accepts fixed_seed")
        return self


class StyleProfileV1(StrictSchema):
    schema_version: Literal[1]
    profile_id: StableId
    base_model_capability: StableId
    checkpoint_hash: Sha256
    lora: Optional[AdapterReference] = None
    prompt_trigger_tokens: List[StrictStr] = Field(default_factory=list, max_length=64)
    negative_prompt: StrictStr = Field(default="", max_length=1000)
    native_pixel_grid: PixelGrid
    palette_policy: PalettePolicy
    alpha_policy: AlphaPolicy
    antialiasing: Literal["off", "on", "profile"]
    candidate_count: StrictInt = Field(ge=1, le=16)
    seed_policy: SeedPolicy
    postprocess_pipeline: List[StableId] = Field(default_factory=list, max_length=64)


class BoneDefinition(StrictSchema):
    bone_id: StableId
    parent_bone_id: Optional[StableId] = None
    rest_x: StrictFloat
    rest_y: StrictFloat
    rest_rotation_degrees: StrictFloat
    tip_length: StrictFloat = Field(ge=0.0)


class AssetSlotV1(StrictSchema):
    slot_id: StableId
    part_id: StableId
    bone_id: StableId
    width: StrictInt = Field(ge=16, le=1024)
    height: StrictInt = Field(ge=16, le=1024)
    anchor: PixelAnchor
    allowed_opaque_bounds: PixelBounds
    required_channels: List[
        Literal["base_rgb", "primary", "secondary", "tertiary", "depth", "normal", "alpha"]
    ] = Field(min_length=1, max_length=7)
    prompt: StrictStr = Field(min_length=1, max_length=1000)
    negative_prompt: StrictStr = Field(default="", max_length=500)
    candidate_count: StrictInt = Field(ge=1, le=16)
    retry_count: StrictInt = Field(ge=0, le=10)
    validation_rules: List[StableId] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def validate_slot(self):
        if self.anchor.x >= self.width or self.anchor.y >= self.height:
            raise ValueError("Anchor must be inside the exact slot")
        if self.allowed_opaque_bounds.max_x >= self.width:
            raise ValueError("Opaque bounds exceed the exact slot width")
        if self.allowed_opaque_bounds.max_y >= self.height:
            raise ValueError("Opaque bounds exceed the exact slot height")
        if "base_rgb" not in self.required_channels or "alpha" not in self.required_channels:
            raise ValueError("Every slot requires base_rgb and alpha channels")
        if len(set(self.required_channels)) != len(self.required_channels):
            raise ValueError("Required channels must be unique")
        return self


class ProportionProfile(StrictSchema):
    profile_id: StableId
    scale_x: StrictFloat = Field(gt=0.0)
    scale_y: StrictFloat = Field(gt=0.0)
    torso_elongation: StrictFloat = Field(gt=0.0)
    limb_skew_x: StrictFloat


class RigRecipeV1(StrictSchema):
    schema_version: Literal[1]
    rig_recipe_id: StableId
    bones: List[BoneDefinition] = Field(min_length=1, max_length=256)
    parts: List[AssetSlotV1] = Field(min_length=1, max_length=256)
    proportion_profiles: List[ProportionProfile] = Field(
        default_factory=list, max_length=64
    )

    @model_validator(mode="after")
    def validate_rig(self):
        bone_ids = [bone.bone_id for bone in self.bones]
        if len(set(bone_ids)) != len(bone_ids):
            raise ValueError("Bone IDs must be unique")
        bone_id_set = set(bone_ids)
        for bone in self.bones:
            if (
                bone.parent_bone_id is not None
                and bone.parent_bone_id not in bone_id_set
            ):
                raise ValueError(
                    f"Bone '{bone.bone_id}' references unknown parent "
                    f"'{bone.parent_bone_id}'"
                )

        visiting = set()
        visited = set()

        def visit(bone_id):
            if bone_id in visiting:
                raise ValueError("Rig bone hierarchy contains a cycle")
            if bone_id in visited:
                return
            visiting.add(bone_id)
            bone = next(item for item in self.bones if item.bone_id == bone_id)
            if bone.parent_bone_id is not None:
                visit(bone.parent_bone_id)
            visiting.remove(bone_id)
            visited.add(bone_id)

        for bone_id in bone_ids:
            visit(bone_id)

        roots = sum(bone.parent_bone_id is None for bone in self.bones)
        if roots != 1:
            raise ValueError("Rig recipe requires exactly one root bone")

        slot_ids = [part.slot_id for part in self.parts]
        part_ids = [part.part_id for part in self.parts]
        if len(set(slot_ids)) != len(slot_ids):
            raise ValueError("Slot IDs must be unique")
        if len(set(part_ids)) != len(part_ids):
            raise ValueError("Part IDs must be unique")
        for part in self.parts:
            if part.bone_id not in bone_id_set:
                raise ValueError(
                    f"Slot '{part.slot_id}' references unknown bone '{part.bone_id}'"
                )

        profile_ids = [profile.profile_id for profile in self.proportion_profiles]
        if len(set(profile_ids)) != len(profile_ids):
            raise ValueError("Proportion profile IDs must be unique")
        return self


class ChannelDefinition(StrictSchema):
    channel_id: StableId
    role: Literal["base_rgb", "primary", "secondary", "tertiary", "depth", "normal", "alpha"]
    encoding: Literal["rgba", "grayscale", "indexed", "binary"]
    width: StrictInt = Field(ge=16, le=1024)
    height: StrictInt = Field(ge=16, le=1024)
    range_min: StrictInt = Field(ge=0, le=65535)
    range_max: StrictInt = Field(ge=0, le=65535)
    required: bool

    @model_validator(mode="after")
    def validate_range(self):
        if self.range_max < self.range_min:
            raise ValueError("Channel range_max must be >= range_min")
        return self


class DepthMapMetadataV1(StrictSchema):
    schema_version: Literal[1]
    near_value: StrictInt = Field(ge=0, le=65535)
    far_value: StrictInt = Field(ge=0, le=65535)
    invert_source: StrictBool

    @model_validator(mode="after")
    def validate_endpoints(self):
        if self.near_value == self.far_value:
            raise ValueError("Depth near_value and far_value must differ")
        return self


class NormalMapMetadataV1(StrictSchema):
    schema_version: Literal[1]
    coordinate_space: Literal["image_tangent"]
    x_positive: Literal["right"]
    y_positive: Literal["up"]
    z_positive: Literal["toward_viewer"]
    channel_order: Literal["rgb_xyz"]
    value_encoding: Literal["unorm8"]


class ChannelProfileV1(StrictSchema):
    schema_version: Literal[1]
    channel_profile_id: StableId
    channels: List[ChannelDefinition] = Field(min_length=1, max_length=64)
    depth_map_metadata: Optional[DepthMapMetadataV1] = None
    normal_map_metadata: Optional[NormalMapMetadataV1] = None

    @model_validator(mode="after")
    def validate_channels(self):
        channel_ids = [channel.channel_id for channel in self.channels]
        roles = [channel.role for channel in self.channels]
        if len(set(channel_ids)) != len(channel_ids):
            raise ValueError("Channel IDs must be unique")
        if len(set(roles)) != len(roles):
            raise ValueError("Channel roles must be unique")
        required_roles = {"base_rgb", "primary", "secondary", "tertiary", "alpha"}
        if not required_roles.issubset(set(roles)):
            raise ValueError(
                "Channel profile requires base_rgb, primary, secondary, tertiary, "
                "and alpha roles"
            )
        definitions = {channel.role: channel for channel in self.channels}
        depth = definitions.get("depth")
        if depth is None and self.depth_map_metadata is not None:
            raise ValueError(
                "Depth channel and depth_map_metadata must be declared together"
            )
        if depth is not None:
            depth_metadata = self.depth_map_metadata
            if depth_metadata is None:
                raise ValueError(
                    "Depth channel and depth_map_metadata must be declared together"
                )
            if depth.encoding != "grayscale":
                raise ValueError("Depth channel encoding must be grayscale")
            if (
                depth_metadata.near_value < depth.range_min
                or depth_metadata.near_value > depth.range_max
                or depth_metadata.far_value < depth.range_min
                or depth_metadata.far_value > depth.range_max
            ):
                raise ValueError(
                    "Depth near/far values must be within the channel range"
                )

        normal = definitions.get("normal")
        if normal is None and self.normal_map_metadata is not None:
            raise ValueError(
                "Normal channel and normal_map_metadata must be declared together"
            )
        if normal is not None:
            if self.normal_map_metadata is None:
                raise ValueError(
                    "Normal channel and normal_map_metadata must be declared together"
                )
            if (
                normal.encoding != "rgba"
                or normal.range_min != 0
                or normal.range_max != 255
            ):
                raise ValueError(
                    "Normal channels require RGBA UNORM8 with range 0..255"
                )
        return self


VariantAxis = Literal[
    "palette",
    "primary_color",
    "secondary_color",
    "tertiary_color",
    "accessory",
    "equipment",
    "body_profile",
    "material_profile",
    "channel_override",
]


class VariantDefinition(StrictSchema):
    variant_id: StableId
    axes: Dict[VariantAxis, StrictStr] = Field(min_length=1, max_length=64)


class VariantSetV1(StrictSchema):
    schema_version: Literal[1]
    variant_set_id: StableId
    variants: List[VariantDefinition] = Field(min_length=1, max_length=256)

    @model_validator(mode="after")
    def validate_variants(self):
        variant_ids = [variant.variant_id for variant in self.variants]
        if len(set(variant_ids)) != len(variant_ids):
            raise ValueError("Variant IDs must be unique")
        return self


class PaletteV1(StrictSchema):
    schema_version: Literal[1]
    palette_id: StableId
    colors: List[HexColor] = Field(min_length=1, max_length=256)
    max_colors: Optional[StrictInt] = Field(default=None, ge=1, le=256)
    dither: bool
    preserve_alpha: bool

    @model_validator(mode="after")
    def validate_palette(self):
        if len(set(self.colors)) != len(self.colors):
            raise ValueError("Palette colors must be unique")
        if self.max_colors is not None and len(self.colors) > self.max_colors:
            raise ValueError("Palette color count exceeds max_colors")
        return self


class ChecksumsV1(StrictSchema):
    schema_version: Literal[1]
    checksums_id: StableId
    files: Dict[PackPath, Sha256] = Field(min_length=1, max_length=4096)


class AssetPackCandidateApprovalV1(StrictSchema):
    candidate_id: StableId
    provider_recipe_id: StableId
    checksum: Sha256
    status: Literal["approved"]
    reason: Optional[StrictStr] = Field(default=None, max_length=500)
    reviewed_at: StrictFloat = Field(ge=0.0)
    validation_report: "CandidateValidationReportV1"

    @model_validator(mode="after")
    def validate_approval(self):
        if (
            self.validation_report.result != "passed"
            or self.validation_report.candidate_checksum != self.checksum
        ):
            raise ValueError(
                "Approved candidate report must pass and match its checksum"
            )
        return self


class PartFileReference(StrictSchema):
    part_id: StableId
    variant_id: Optional[StableId] = None
    approval: AssetPackCandidateApprovalV1
    base_path: PackPath
    channel_paths: Dict[
        Literal["base_rgb", "primary", "secondary", "tertiary", "alpha"],
        PackPath,
    ] = Field(min_length=1, max_length=5)
    depth_path: Optional[PackPath] = None
    normal_path: Optional[PackPath] = None
    preview_path: Optional[PackPath] = None

    @model_validator(mode="after")
    def validate_paths(self):
        required = {"base_rgb", "primary", "secondary", "tertiary", "alpha"}
        if not required.issubset(self.channel_paths):
            raise ValueError("Part file reference requires all core image channels")
        if self.base_path != self.channel_paths["base_rgb"]:
            raise ValueError("Base path must match the base_rgb channel path")
        return self


class AssetPackManifest(StrictSchema):
    schema_version: Literal[1]
    pack_id: StableId
    style_profile_id: StableId
    rig_recipe_id: StableId
    variant_set_id: StableId
    channel_profile_id: StableId
    palette_id: StableId
    checksums_id: StableId
    files: List[PackPath] = Field(min_length=1, max_length=4096)
    parts: List[PartFileReference] = Field(min_length=1, max_length=256)

    @model_validator(mode="after")
    def validate_manifest(self):
        if len(set(self.files)) != len(self.files):
            raise ValueError("Manifest files must be unique")
        part_keys = [(part.part_id, part.variant_id) for part in self.parts]
        if len(set(part_keys)) != len(part_keys):
            raise ValueError("Manifest part and variant pairs must be unique")
        candidate_ids = [part.approval.candidate_id for part in self.parts]
        if len(set(candidate_ids)) != len(candidate_ids):
            raise ValueError("Manifest candidate IDs must be unique")
        for part in self.parts:
            referenced = [
                part.base_path,
                *part.channel_paths.values(),
            ]
            if part.depth_path is not None:
                referenced.append(part.depth_path)
            if part.normal_path is not None:
                referenced.append(part.normal_path)
            if part.preview_path is not None:
                referenced.append(part.preview_path)
            if any(path not in self.files for path in referenced):
                raise ValueError(
                    f"Part '{part.part_id}' references a file absent from manifest.files"
                )
        return self


class AssetPackV1(StrictSchema):
    schema_version: Literal[1]
    manifest: AssetPackManifest
    style_profile: StyleProfileV1
    rig_recipe: RigRecipeV1
    variant_set: VariantSetV1
    channel_profile: ChannelProfileV1
    palette: PaletteV1
    provider_recipes: List["ProviderRecipeV1"] = Field(min_length=1, max_length=64)
    checksums: ChecksumsV1

    @model_validator(mode="after")
    def validate_pack(self):
        manifest = self.manifest
        if manifest.style_profile_id != self.style_profile.profile_id:
            raise ValueError("Manifest style_profile_id mismatch")
        if manifest.rig_recipe_id != self.rig_recipe.rig_recipe_id:
            raise ValueError("Manifest rig_recipe_id mismatch")
        if manifest.variant_set_id != self.variant_set.variant_set_id:
            raise ValueError("Manifest variant_set_id mismatch")
        if manifest.channel_profile_id != self.channel_profile.channel_profile_id:
            raise ValueError("Manifest channel_profile_id mismatch")
        if manifest.palette_id != self.palette.palette_id:
            raise ValueError("Manifest palette_id mismatch")
        if manifest.checksums_id != self.checksums.checksums_id:
            raise ValueError("Manifest checksums_id mismatch")

        rig_part_ids = {part.part_id for part in self.rig_recipe.parts}
        base_part_ids = {
            part.part_id for part in manifest.parts if part.variant_id is None
        }
        if rig_part_ids != base_part_ids:
            raise ValueError("Manifest must contain one base asset for each rig part")

        variant_ids = {variant.variant_id for variant in self.variant_set.variants}
        recipe_ids = {recipe.recipe_id for recipe in self.provider_recipes}
        if len(recipe_ids) != len(self.provider_recipes):
            raise ValueError("Asset pack provider recipe IDs must be unique")
        for part in manifest.parts:
            if part.variant_id is not None and part.variant_id not in variant_ids:
                raise ValueError(
                    f"Part '{part.part_id}' references an unknown variant"
                )
            if part.approval.provider_recipe_id not in recipe_ids:
                raise ValueError(
                    f"Candidate '{part.approval.candidate_id}' references an unknown provider recipe"
                )

        channel_roles = {channel.role for channel in self.channel_profile.channels}
        for part in manifest.parts:
            if not set(part.channel_paths).issubset(channel_roles):
                raise ValueError(
                    f"Part '{part.part_id}' references an unknown channel role"
                )

        expected_checksums = {*manifest.files, "manifest.json"}
        if set(self.checksums.files) != expected_checksums:
            raise ValueError(
                "Checksums must cover every data file and manifest.json, but not checksums.json"
            )
        return self


class CustomNodeRequirement(StrictSchema):
    node_id: StableId
    version: ApiContractVersion


class ProviderRecipeV1(StrictSchema):
    schema_version: Literal[1]
    recipe_id: StableId
    provider_id: StableId
    capability_id: StableId
    api_contract_version: ApiContractVersion
    workflow_hash: Sha256
    required_custom_nodes: List[CustomNodeRequirement] = Field(
        default_factory=list, max_length=64
    )
    model_hash: Sha256
    lora: Optional[AdapterReference] = None
    input_mapping: Dict[StableId, StrictStr] = Field(
        min_length=1, max_length=256
    )
    output_mapping: Dict[StableId, StrictStr] = Field(
        min_length=1, max_length=64
    )
    hardware_profile: StableId
    quality_tier: Literal["minimal", "low", "medium", "high", "ultra"]
    timeout_seconds: StrictInt = Field(ge=1, le=3600)
    retry_count: StrictInt = Field(ge=0, le=10)
    cancellation_policy: Literal["cancel", "wait", "fail"]
    idempotency_policy: Literal["none", "caller", "provider"]
    seed_policy: SeedPolicy
    dimensions: PixelGrid
    channel_requirements: List[
        Literal["base_rgb", "primary", "secondary", "tertiary", "depth", "normal", "alpha"]
    ] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def validate_recipe(self):
        if len(set(self.channel_requirements)) != len(self.channel_requirements):
            raise ValueError("Channel requirements must be unique")
        node_ids = [
            requirement.node_id for requirement in self.required_custom_nodes
        ]
        if len(set(node_ids)) != len(node_ids):
            raise ValueError("Custom node IDs must be unique")
        return self


CandidateAssetRole = Literal[
    "base_rgb",
    "primary",
    "secondary",
    "tertiary",
    "depth",
    "normal",
    "alpha",
]


class CandidateValidationRequestV1(StrictSchema):
    schema_version: Literal[1]
    candidate_id: StableId
    part_id: StableId
    variant_id: Optional[StableId] = None
    provider_recipe_id: StableId
    assets: Dict[CandidateAssetRole, StrictStr] = Field(
        min_length=1,
        max_length=7,
    )

    @model_validator(mode="after")
    def validate_assets(self):
        if "base_rgb" not in self.assets:
            raise ValueError("Candidate assets require base_rgb")
        if sum(len(asset) for asset in self.assets.values()) > 32 * 1024 * 1024:
            raise ValueError("Candidate image payload exceeds the 32 MiB limit")
        return self


class ValidationCheckV1(StrictSchema):
    check_id: Literal[
        "candidate_configuration",
        "required_channels",
        "slot_geometry",
        "color_masks",
        "alpha_channel",
        "depth_map",
        "normal_map",
    ]
    status: Literal["passed", "failed", "skipped"]
    message: StrictStr = Field(min_length=1, max_length=500)


class CandidateValidationReportV1(StrictSchema):
    schema_version: Literal[1]
    candidate_checksum: Sha256
    result: Literal["passed", "failed"]
    checks: List[ValidationCheckV1] = Field(min_length=1, max_length=16)

    @model_validator(mode="after")
    def validate_report(self):
        check_ids = [check.check_id for check in self.checks]
        if len(set(check_ids)) != len(check_ids):
            raise ValueError("Validation check IDs must be unique")
        has_failure = any(check.status == "failed" for check in self.checks)
        if (self.result == "failed") != has_failure:
            raise ValueError("Validation report result must match its checks")
        return self


AssetPackCandidateApprovalV1.model_rebuild()
AssetPackV1.model_rebuild()


class CandidateRecordV1(StrictSchema):
    candidate_id: StableId
    part_id: StableId
    variant_id: Optional[StableId] = None
    provider_recipe_id: StableId
    checksum: Sha256
    status: Literal["pending", "approved", "rejected"]
    reason: Optional[StrictStr] = Field(default=None, max_length=500)
    validation_report: Optional[CandidateValidationReportV1] = None
    reviewed_at: Optional[StrictFloat] = Field(default=None, ge=0.0)


class CandidateDecisionRequestV1(StrictSchema):
    action: Literal["approve", "reject"]
    reason: Optional[StrictStr] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_reason(self):
        if self.action == "reject" and not self.reason:
            raise ValueError("Rejecting a candidate requires a reason")
        return self


class ReviewStateV1(StrictSchema):
    schema_version: Literal[1]
    review_id: StableId
    candidates: List[CandidateRecordV1] = Field(
        min_length=1, max_length=4096
    )

    @model_validator(mode="after")
    def validate_candidates(self):
        candidate_ids = [candidate.candidate_id for candidate in self.candidates]
        if len(set(candidate_ids)) != len(candidate_ids):
            raise ValueError("Candidate IDs must be unique")
        return self


class AssetPipelineProjectStateV1(StrictSchema):
    schema_version: Literal[1]
    asset_pack: Optional[AssetPackV1] = None
    style_profile: Optional[StyleProfileV1] = None
    rig_recipe: Optional[RigRecipeV1] = None
    variant_set: Optional[VariantSetV1] = None
    channel_profile: Optional[ChannelProfileV1] = None
    palette: Optional[PaletteV1] = None
    provider_recipes: List[ProviderRecipeV1] = Field(
        default_factory=list, max_length=64
    )
    review_state: Optional[ReviewStateV1] = None

    @model_validator(mode="after")
    def validate_state(self):
        recipe_ids = [recipe.recipe_id for recipe in self.provider_recipes]
        if len(set(recipe_ids)) != len(recipe_ids):
            raise ValueError("Provider recipe IDs must be unique")
        if self.asset_pack is not None:
            if (
                self.style_profile is not None
                and self.asset_pack.style_profile.profile_id
                != self.style_profile.profile_id
            ):
                raise ValueError("Asset pack and style profile IDs must match")
            if (
                self.rig_recipe is not None
                and self.asset_pack.rig_recipe.rig_recipe_id
                != self.rig_recipe.rig_recipe_id
            ):
                raise ValueError("Asset pack and rig recipe IDs must match")
        return self
