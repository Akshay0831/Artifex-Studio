import logging
from dataclasses import dataclass
from typing import Dict, List, Optional, Set

from pydantic import ValidationError

from models.plugin_manifest_schemas import PluginManifestV1


logger = logging.getLogger("studio.backend.services.plugin_registry")


class PluginRegistryError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class TrustedPluginEntrypoint:
    entrypoint_id: str
    capability_ids: frozenset[str]
    contract_version: str


class PluginRegistry:
    ARTIFEX_CONTRACT_VERSION = "1.0.0"

    def __init__(self):
        self._manifests: Dict[str, PluginManifestV1] = {}
        self._active: Set[str] = set()
        self._trusted_entrypoints: Dict[str, TrustedPluginEntrypoint] = {}

    def register_trusted_entrypoint(
        self,
        entrypoint_id: str,
        capability_ids: List[str],
        contract_version: str,
    ) -> None:
        if entrypoint_id in self._trusted_entrypoints:
            raise PluginRegistryError(
                "duplicate_trusted_entrypoint",
                f"Trusted plugin entrypoint '{entrypoint_id}' is already registered",
            )
        if not capability_ids:
            raise PluginRegistryError(
                "missing_capabilities",
                "Trusted plugin entrypoint requires at least one capability",
            )
        self._trusted_entrypoints[entrypoint_id] = TrustedPluginEntrypoint(
            entrypoint_id=entrypoint_id,
            capability_ids=frozenset(capability_ids),
            contract_version=contract_version,
        )

    def register_manifest(
        self,
        manifest: PluginManifestV1 | Dict[str, object],
    ) -> PluginManifestV1:
        try:
            validated = PluginManifestV1.model_validate(manifest)
        except ValidationError as error:
            raise PluginRegistryError(
                "invalid_manifest",
                "Plugin manifest is invalid",
            ) from error
        if validated.plugin_id in self._manifests:
            raise PluginRegistryError(
                "duplicate_plugin",
                f"Plugin '{validated.plugin_id}' is already registered",
            )
        if (
            self.ARTIFEX_CONTRACT_VERSION
            not in validated.compatible_contract_versions
        ):
            raise PluginRegistryError(
                "unsupported_contract",
                f"Plugin '{validated.plugin_id}' does not support Artifex "
                f"contract {self.ARTIFEX_CONTRACT_VERSION}",
            )
        self._validate_entrypoints(validated)
        self._manifests[validated.plugin_id] = validated
        return validated

    def _validate_entrypoints(self, manifest: PluginManifestV1) -> None:
        entrypoint_ids = [
            manifest.backend_entrypoint_id,
            manifest.frontend_entrypoint_id,
        ]
        for entrypoint_id in entrypoint_ids:
            if entrypoint_id is None:
                continue
            if entrypoint_id not in self._trusted_entrypoints:
                raise PluginRegistryError(
                    "untrusted_entrypoint",
                    f"Plugin '{manifest.plugin_id}' uses untrusted entrypoint "
                    f"'{entrypoint_id}'",
                )
        for capability in manifest.capabilities:
            entrypoint_id = (
                capability.backend_entrypoint_id
                or capability.frontend_entrypoint_id
            )
            if entrypoint_id is None:
                continue
            trusted = self._trusted_entrypoints.get(entrypoint_id)
            if trusted is None:
                raise PluginRegistryError(
                    "untrusted_capability_entrypoint",
                    f"Plugin '{manifest.plugin_id}' uses untrusted capability "
                    f"entrypoint '{entrypoint_id}'",
                )
            if capability.capability_id not in trusted.capability_ids:
                raise PluginRegistryError(
                    "capability_entrypoint_mismatch",
                    f"Capability '{capability.capability_id}' is not exposed by "
                    f"entrypoint '{entrypoint_id}'",
                )
            if capability.contract_version != trusted.contract_version:
                raise PluginRegistryError(
                    "capability_contract_mismatch",
                    f"Capability '{capability.capability_id}' contract "
                    f"'{capability.contract_version}' does not match entrypoint "
                    f"'{trusted.contract_version}'",
                )

    def activate(self, plugin_id: str) -> PluginManifestV1:
        manifest = self._get(plugin_id)
        if plugin_id in self._active:
            return manifest
        missing = [
            dependency
            for dependency in manifest.dependencies
            if dependency not in self._active
        ]
        if missing:
            raise PluginRegistryError(
                "missing_dependencies",
                f"Plugin '{plugin_id}' has missing dependencies; "
                f"requires active dependencies: "
                f"{', '.join(missing)}",
            )
        self._active.add(plugin_id)
        logger.info("Activated plugin %s", plugin_id)
        return manifest

    def deactivate(self, plugin_id: str) -> PluginManifestV1:
        manifest = self._get(plugin_id)
        dependents = [
            active_id
            for active_id in self._active
            if plugin_id in self._manifests[active_id].dependencies
        ]
        if dependents:
            raise PluginRegistryError(
                "active_dependents",
                f"Plugin '{plugin_id}' is required by active plugins: "
                f"{', '.join(sorted(dependents))}",
            )
        self._active.discard(plugin_id)
        logger.info("Deactivated plugin %s", plugin_id)
        return manifest

    def unload(self, plugin_id: str) -> PluginManifestV1:
        manifest = self._get(plugin_id)
        if plugin_id in self._active:
            raise PluginRegistryError(
                "plugin_active",
                f"Plugin '{plugin_id}' must be deactivated before unload",
            )
        del self._manifests[plugin_id]
        logger.info("Unloaded plugin %s", plugin_id)
        return manifest

    def list_manifests(self) -> List[PluginManifestV1]:
        return [
            self._manifests[plugin_id]
            for plugin_id in sorted(self._manifests)
        ]

    def list_active(self) -> List[PluginManifestV1]:
        return [
            self._manifests[plugin_id]
            for plugin_id in sorted(self._active)
        ]

    def is_active(self, plugin_id: str) -> bool:
        return plugin_id in self._active

    def _get(self, plugin_id: str) -> PluginManifestV1:
        manifest = self._manifests.get(plugin_id)
        if manifest is None:
            raise PluginRegistryError(
                "plugin_not_found",
                f"Plugin '{plugin_id}' is not registered",
            )
        return manifest


plugin_registry = PluginRegistry()
