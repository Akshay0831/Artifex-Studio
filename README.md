# Artifex Studio

Artifex Studio is a standalone, general-purpose, local-first creative studio
with a React/TypeScript frontend and FastAPI backend. It combines image editing
and generation with audio composition; provider/model availability depends on
the configured backend.

## Key Capabilities & Features
- **Image editing and palettes:** Layered canvas editing, generation controls, fixed/extracted palettes, color limits, dithering, and alpha preservation. The high-resolution pixel-art preset raises the longest requested side to 1024 px (selected-layer bounds take precedence), adds style guidance, and defaults to a global 16-color post-generation limit. A selected local reference can supply a palette without sending the image to a model.
- **Projects and assets:** Art and Audio have separate Project Manager and AI Tools panels. The Project Manager creates/opens projects, edits metadata, uploads and manages image/audio files (preview, purpose, reuse, download, removal), and imports/exports project bundles and neutral asset packs. Image references open as persistent editor tabs with separate canvas state and active-session undo; copy/cut/paste moves selected objects between tabs. Bundles preserve metadata, original files, and per-project Yjs editor state.
- **Audio:** Multi-track arranging, draggable song sections, piano/drum MIDI, synchronized velocity editing, scoped operations, effects, undo/redo, and MIDI export. Audio AI Tools provides text-model MIDI edits scoped to selected tracks/section/range and deterministic local patterns. WAV preview/render supports one selected track and zone, with supported effects and automation.
- **Image providers:** The UI uses backend-declared capabilities and matching validated recipes. Diffusers supports SDXL, SD 1.5, and FLUX pipelines; weights download on first use. ComfyUI uses an application-owned SDXL workflow, discovers checkpoints, persists the selected checkpoint per project, and uses the official API v2 proxy on loopback. Configure `COMFYUI_BASE_URL` (default `http://127.0.0.1:8188`), `COMFY_BASE_URL` (default `http://127.0.0.1:8189`), `COMFY_DEFAULT_CHECKPOINT`, and `COMFY_PROXY_AUTOSTART` in the backend environment. Run history stores allowlisted, non-secret recipe and workflow/model/adapter hashes; checkpoint discovery does not verify model hashes or replace human review.
- **Text models:** Optional cloud profiles and Ollama/LM Studio are separate from image providers. Text models can refine Art prompts and edit selected MIDI ranges; they do not generate images/audio or analyze media references.
- **Workspace and storage:** Panels can be resized, reordered, stacked, or split; layouts and collapsed state persist. Sections reorder from dedicated handles, with Alt+ArrowUp/Down support. Project metadata, editor state, and references are stored locally. Native bundles target Windows, macOS, and Linux.

## Workspace Appearance and Layout

These screenshots show original sample content in the local **Artifex Studio — Sample Showcase** project. The Audio Mixer image shows editable MIDI, not rendered audio.

**Art Studio — layered geometric landscape**

![Art Studio editing an original geometric landscape in the Sample Showcase project](screenshots/sample-art-editor.png)

**Audio Mixer — arranger and editable drum pattern**

![Audio Mixer showing a MIDI drum pattern in the Sample Showcase project](screenshots/sample-audio-arrangement.png)

### Appearance and motion preferences
- Theme, accent, spacing, density, corner radius, and motion preferences persist locally; reduced-motion preferences are respected.
- The workspace is a saved split tree without fixed dock slots or panel tabs. Drag panels to stack or split them; Art has a separate Canvas/Layers/Tool Options workspace.
- History & Activity displays proposals and project history when available. The frontend uses same-origin HTTP/WebSocket requests; image generation requires a connected backend WebSocket.

## 📦 Installation

### Quick Start
1. Download the Windows, Linux, or macOS ZIP from the [GitHub prereleases](https://github.com/Akshay0831/Artifex-Studio/releases) page.
2. Extract it into a user-writable folder and launch `ArtifexStudio.exe` on Windows or `ArtifexStudio` on macOS/Linux.
3. Open **http://127.0.0.1:8000**; API documentation is at **http://127.0.0.1:8000/docs**.

Bundles are unsigned portable applications, not installers; Python and Node.js are not required. Model weights and provider credentials are not bundled. Linux alpha bundles use CPU-only PyTorch; CUDA is unavailable in those bundles.
Unsigned bundles may trigger operating-system warnings. Project data is stored
in the user's application-data directory.

### Build from source
Requirements: Python 3.10–3.12, Node.js/npm (Node.js 20 is used in CI), and
network access for initial dependencies. Python 3.13 is not supported by the
current NumPy constraint.

1. Clone the repository and run the platform setup script:
   - **Windows**: `setup-windows.bat`
   - **macOS**: `bash setup-macos.sh`
   - **Linux**: `bash setup-linux.sh`
2. Start the app:
   - **Windows**: `start-studio.bat`
   - **macOS/Linux**: `bash start-studio.sh`
3. Use the launcher; do not open the built `index.html` directly. Windows
   setup installs CUDA-enabled PyTorch when `nvidia-smi` detects an NVIDIA GPU,
   which may require a multi-gigabyte download. Linux/macOS setup is unchanged.

For manual source setup, run `python setup.py` from the repository root.

### Alpha limitations
- **Unavailable operations:** Provider-generated audio, audio-reference analysis/MIDI transcription, reference-conditioned image/audio generation, scene-context extraction, inpainting/outpainting, full-song/master-effect WAV rendering, training, and multi-user sharing/authorization are not implemented. Unavailable scene analysis is reported by the UI.
- **Provider readiness:** Live Diffusers model acceptance is still required before production-readiness claims. Comfy asset-profile replay still needs model/workflow hash verification and adapter/custom-node readiness.
- **Generation:** Palette limits are post-processing; they neither condition the model nor derive palettes from stored references. The pixel-art preset is guidance, not a quality guarantee, and the generation UI does not create depth maps or enforce per-part palettes. Authored depth requires dimension validation and review.
- **Connection and profiles:** Generation requires a connected backend WebSocket. The UI warns that in-flight server work cannot be cancelled. API and local-model profiles are held in backend memory and cleared when the backend restarts.
- **Persistence and security:** Editor state is autosaved and bundled only for the selected project; without an active project it is not persisted. Real-time collaboration is unavailable; local project storage has no access control, so do not expose the server to untrusted networks.
- **Caching:** Redis is disabled by default; the bounded in-memory cache works without it. Enable it with `CACHE_REDIS_ENABLED=true` and configure `CACHE_REDIS_URL`.

## Project Structure

```
artifex-studio/
├── frontend/         # React/TypeScript application
├── backend/          # FastAPI services and tests
├── scripts/          # Deployment and utility scripts
└── docs/             # Documentation build output (ignored by Git)
```

### Core and extension boundaries

- `frontend/src/core` owns shared services, project persistence and Project Manager workflows, settings, reusable UI, error boundaries, layout, localization, modality-neutral hooks, and the extension host. `frontend/src/main.tsx` registers extensions before Core starts; Core does not import Art or Audio.
- `frontend/src/features/art` and `frontend/src/features/audio` own their views, AI Tools, tool lookups, modality state, and handlers. Art's AI Tools is the single in-app image-generation workflow. `/api/tools` is the external-agent API, not a second Art UI.
- The dock workspace persists a configurable split tree, migrates older layouts, and removes empty splits. Core dispatches through typed extension contracts rather than modality-specific branches.
- Core owns shared locale metadata, language selection, fallback, and strings; Art and Audio contribute feature locales. Their English schemas are separate, and `npm run check:locales` validates resources and rejects duplicate keys, unknown paths/locales, and non-string translations.

## Development

The project consists of a React/TypeScript frontend and Python backend.

### Run the development services

The Vite frontend runs on port 3000; the backend runs on port 8000. From the
repository root:

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

After platform setup, run the backend from `backend/` with its configured
virtual environment:

- **Windows:** `..\.venv\Scripts\python.exe -m pip install -r requirements.txt`, then `..\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000`
- **macOS/Linux:** `../.venv/bin/python -m pip install -r requirements.txt`, then `../.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8000`

### Validate

```powershell
.\.venv\Scripts\python.exe -m compileall -q backend
.\.venv\Scripts\python.exe -m pytest backend\tests
```

```bash
./.venv/bin/python -m compileall -q backend
./.venv/bin/python -m pytest backend/tests
```

Run frontend validation from the repository root:

```bash
npm --prefix frontend test
npm --prefix frontend run build
```

## External agent and MCP integration

Artifex exposes provider-neutral external-agent endpoints for LLMs, harnesses,
and MCP-compatible clients:

- `GET /api/tools/manifest` describes the implemented tools and strict JSON
  schemas.
- `GET /api/art/providers` lists registered image providers and their declared
  capabilities; it does not prove that a provider endpoint or workflow is live.
- `GET /api/art/comfy/checkpoints` lists installed Comfy checkpoint identities
  and reports whether the API v2 proxy is reachable.
- `POST /api/tools/call` invokes an implemented tool by name.
- `POST /api/tools/mcp` accepts MCP-compatible JSON-RPC 2.0 methods
  `initialize`, `tools/list`, and `tools/call`.

The implemented tools are `image.generate`, `image.checkpoints.list`,
`asset.project.get-state`, `asset.candidate.validate`,
`asset.pack.export`, and `asset.pack.import`. Image generation requires exact
provider/declaration fields only from the selected provider configuration;
generated output is pending human review and must not be treated as approved
asset-pack content. Inpainting and audio generation are not advertised until
their providers and acceptance fixtures exist.

Example MCP initialization:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
```

Example image-tool call:

```json
{
  "jsonrpc":"2.0",
  "id":2,
  "method":"tools/call",
  "params":{
    "name":"image.generate",
    "arguments":{"prompt":"128x128 exact-slot hero head","seed":42,"steps":20,"width":128,"height":128}
  }
}
```

External clients must validate returned `requires_review`/`approval_state`
claims and use the existing project asset-pipeline candidate/pack endpoints
before approval or export. Credentials are never accepted or returned by the
tool manifest/profile contract.

## Contributing

Contributions are welcome.

## 📄 License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.

---
