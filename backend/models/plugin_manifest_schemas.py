from typing import Annotated, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StrictStr, model_validator


StableId = Annotated[
    str,
    Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$"),
]
Semver = Annotated[
    str,
    Field(pattern=r"^\d+\.\d+\.\d+$"),
]


class StrictPluginSchema(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        strict=True,
        str_strip_whitespace=True,
        validate_assignment=True,
    )


class PluginCapability(StrictPluginSchema):
    capability_id: StableId
    contract_version: Semver
    backend_entrypoint_id: Optional[StableId] = None
    frontend_entrypoint_id: Optional[StableId] = None

    @model_validator(mode="after")
    def validate_entrypoint(self):
        if (
            self.backend_entrypoint_id is None
            and self.frontend_entrypoint_id is None
        ):
            raise ValueError(
                "A plugin capability requires a backend or frontend entrypoint"
            )
        return self


class PluginManifestV1(StrictPluginSchema):
    schema_version: Literal[1]
    plugin_id: StableId
    name: StrictStr = Field(min_length=1, max_length=128)
    version: Semver
    author: StrictStr = Field(min_length=1, max_length=128)
    license: StrictStr = Field(min_length=1, max_length=128)
    compatible_contract_versions: List[Semver] = Field(
        min_length=1, max_length=16
    )
    capabilities: List[PluginCapability] = Field(
        min_length=1, max_length=64
    )
    permissions: List[
        Literal[
            "read_canvas",
            "write_canvas",
            "read_project",
            "write_project",
            "network_access",
            "file_access",
            "process",
        ]
    ] = Field(default_factory=list, max_length=16)
    config_schema: Dict[str, object] = Field(default_factory=dict)
    dependencies: List[StableId] = Field(default_factory=list, max_length=64)
    sandbox: Literal["none", "worker", "process"]
    process_boundary: Literal["same_process", "worker", "subprocess"]
    backend_entrypoint_id: Optional[StableId] = None
    frontend_entrypoint_id: Optional[StableId] = None

    @model_validator(mode="after")
    def validate_manifest(self):
        if (
            self.backend_entrypoint_id is None
            and self.frontend_entrypoint_id is None
        ):
            raise ValueError(
                "A plugin manifest requires a backend or frontend entrypoint"
            )
        if len(set(self.compatible_contract_versions)) != len(
            self.compatible_contract_versions
        ):
            raise ValueError("Compatible contract versions must be unique")
        capability_ids = [
            capability.capability_id for capability in self.capabilities
        ]
        if len(set(capability_ids)) != len(capability_ids):
            raise ValueError("Plugin capability IDs must be unique")
        if len(set(self.permissions)) != len(self.permissions):
            raise ValueError("Plugin permissions must be unique")
        if len(set(self.dependencies)) != len(self.dependencies):
            raise ValueError("Plugin dependencies must be unique")
        if self.plugin_id in self.dependencies:
            raise ValueError("A plugin cannot depend on itself")
        if self.sandbox == "none" and self.process_boundary != "same_process":
            raise ValueError(
                "A no-sandbox plugin must use the same-process boundary"
            )
        if self.sandbox == "process" and self.process_boundary != "subprocess":
            raise ValueError(
                "A process-sandbox plugin must use the subprocess boundary"
            )
        return self
