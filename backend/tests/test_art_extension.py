import pytest

from extensions.art_extension import _required_string, handle_generate_image


@pytest.mark.parametrize("value", [None, "", "   ", 42])
def test_required_string_rejects_missing_or_invalid_payload_values(value):
    with pytest.raises(ValueError, match="prompt must be a non-empty string"):
        _required_string({"prompt": value}, "prompt")


def test_required_string_returns_nonempty_payload_text():
    assert _required_string({"prompt": "draw a landscape"}, "prompt") == "draw a landscape"


@pytest.mark.asyncio
async def test_generate_handler_validates_and_forwards_frontend_resolved_profile(monkeypatch):
    profile = {
        "schemaVersion": 1,
        "styleProfileId": "style.fantasy",
        "rigRecipeId": "rig.hero",
        "variantSetId": "variant.default",
        "channelProfileId": "channels.hero",
        "paletteId": "palette.ember",
        "providerRecipeId": "recipe.comfy",
        "seed": 42,
        "providerId": "comfy",
        "capabilityId": "image_generation",
        "dimensions": {"width": 512, "height": 512},
        "postprocessVersion": "exact-slot.v1",
        "credentialsIncluded": False,
    }
    received = {}
    sent = []

    async def fake_generate(prompt, seed, gen_config, stream_callback):
        received.update(gen_config)
        return {"image_base64": "encoded"}

    class FakeWebSocket:
        async def send_json(self, message):
            sent.append(message)

    monkeypatch.setattr("extensions.art_extension.art_service.generate", fake_generate)

    await handle_generate_image(
        FakeWebSocket(),
        {
            "prompt": "direct-slot asset",
            "seed": 42,
            "num_variations": 1,
            "config": {"resolved_profile": profile},
        },
    )

    assert received["resolved_profile"] == profile
    assert sent[0]["type"] == "generation_complete"


@pytest.mark.asyncio
async def test_generate_handler_rejects_invalid_profile_before_provider_dispatch(monkeypatch):
    async def unexpected_generate(*_args, **_kwargs):
        pytest.fail("invalid profile reached image generation")

    class FakeWebSocket:
        async def send_json(self, _message):
            pass

    monkeypatch.setattr("extensions.art_extension.art_service.generate", unexpected_generate)

    with pytest.raises(ValueError, match=r"resolved_profile\.credentialsIncluded"):
        await handle_generate_image(
            FakeWebSocket(),
            {
                "prompt": "direct-slot asset",
                "config": {
                    "resolved_profile": {
                        "schemaVersion": 1,
                        "styleProfileId": "style.fantasy",
                        "providerRecipeId": "recipe.comfy",
                        "seed": 42,
                        "providerId": "comfy",
                        "capabilityId": "image_generation",
                        "dimensions": {"width": 512, "height": 512},
                        "postprocessVersion": "exact-slot.v1",
                        "credentialsIncluded": True,
                    },
                },
            },
        )
