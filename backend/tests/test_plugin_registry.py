import pytest
from fastapi.testclient import TestClient

from app import app
from routes.plugins import plugins as plugins_routes
from services.plugin_registry import PluginRegistry, PluginRegistryError


client = TestClient(app)


def valid_manifest(plugin_id="plugin.alpha", dependencies=None):
    return {
        "schema_version": 1,
        "plugin_id": plugin_id,
        "name": "Alpha Plugin",
        "version": "1.0.0",
        "author": "Artifex",
        "license": "Apache-2.0",
        "compatible_contract_versions": ["1.0.0"],
        "capabilities": [
            {
                "capability_id": "generation_provider",
                "contract_version": "1.0.0",
                "backend_entrypoint_id": "generation_provider",
            }
        ],
        "permissions": ["read_project"],
        "config_schema": {"type": "object"},
        "dependencies": dependencies or [],
        "sandbox": "worker",
        "process_boundary": "worker",
        "backend_entrypoint_id": "generation_provider",
    }


def create_registry():
    registry = PluginRegistry()
    registry.register_trusted_entrypoint(
        "generation_provider",
        ["generation_provider"],
        "1.0.0",
    )
    return registry


def test_plugin_registry_rejects_untrusted_entrypoint():
    registry = PluginRegistry()
    manifest = valid_manifest()

    with pytest.raises(PluginRegistryError, match="untrusted entrypoint"):
        registry.register_manifest(manifest)


def test_plugin_registry_activation_requires_dependencies():
    registry = create_registry()
    registry.register_manifest(valid_manifest("plugin.base"))
    registry.register_manifest(
        valid_manifest("plugin.child", dependencies=["plugin.base"])
    )

    with pytest.raises(PluginRegistryError, match="missing dependencies"):
        registry.activate("plugin.child")

    registry.activate("plugin.base")
    registry.activate("plugin.child")

    assert registry.is_active("plugin.base")
    assert registry.is_active("plugin.child")


def test_plugin_registry_deactivate_and_unload_lifecycle():
    registry = create_registry()
    registry.register_manifest(valid_manifest())
    registry.activate("plugin.alpha")

    with pytest.raises(PluginRegistryError, match="must be deactivated"):
        registry.unload("plugin.alpha")

    registry.deactivate("plugin.alpha")
    unloaded = registry.unload("plugin.alpha")

    assert unloaded.plugin_id == "plugin.alpha"
    assert registry.list_manifests() == []


def test_plugin_api_rejects_untrusted_entrypoint(monkeypatch):
    registry = PluginRegistry()
    monkeypatch.setattr(plugins_routes, "plugin_registry", registry)

    response = client.post("/api/plugins", json=valid_manifest())

    assert response.status_code == 422
    assert "untrusted entrypoint" in response.json()["detail"]


def test_plugin_api_activate_deactivate_and_unload(monkeypatch):
    registry = create_registry()
    monkeypatch.setattr(plugins_routes, "plugin_registry", registry)

    registered = client.post("/api/plugins", json=valid_manifest())
    assert registered.status_code == 201

    activated = client.post("/api/plugins/plugin.alpha/activate")
    assert activated.status_code == 200
    assert activated.json()["plugin_id"] == "plugin.alpha"

    deactivated = client.post("/api/plugins/plugin.alpha/deactivate")
    assert deactivated.status_code == 200

    unloaded = client.delete("/api/plugins/plugin.alpha")
    assert unloaded.status_code == 200
    assert client.get("/api/plugins").json()["plugins"] == []
