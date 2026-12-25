# Artifex Studio

Artifex Studio is a local-first creative studio with a React/TypeScript frontend and FastAPI backend. It combines image editing and generation workflows with audio composition tools; provider/model availability depends on the configured backend and is not guaranteed by the UI alone.

## Key Capabilities & Features
- **Image editing and palettes**: Canvas/layer editing, generation controls, fixed palettes, color limits, dithering, alpha preservation, and extracted output palettes. A selected local reference can supply a palette without sending its image to a model.
- **Projects and references**: Edit project names, descriptions, and tags; upload, preview, and reuse local image/audio references; import/export bundles with project metadata, original reference assets, and per-project Yjs editor state.
- **Audio editing**: A multi-track arranger supports draggable song sections, piano/drum MIDI, synchronized velocity editing, scoped changes, effects, undo/redo, and MIDI export. It can preview and render one selected track/zone offline to WAV with supported effects and automation; full-song/master-effect rendering and provider-generated audio composition are unavailable.
- **Model and provider integration**: Optional cloud profiles; Ollama/LM Studio text models can refine Art prompts and edit selected MIDI ranges. These text models do not provide image/audio generation or reference analysis.
- **Adaptive workspace**: Panels can be reordered, stacked, or split horizontally/vertically; sizes and collapsed state persist. Art has a separate Canvas/Layers/Tool Options workspace.
- **Local MIDI templates**: Deterministic editable patterns and rule-based chords are available; they are not AI-generated or reference-conditioned.
- **Local-first and cross-platform**: Project metadata, editor state, and validated references are stored locally. Native bundles target Windows, macOS, and Linux; the web UI uses React and Tailwind CSS.

> **Capability status:** Project sharing/authorization, reference-conditioned image generation, audio-reference analysis/MIDI extraction, and training are not implemented. Provider-generated audio composition returns an explicit unavailable error; no placeholder output is reported as generated audio.

## Workspace Appearance and Layout

These screenshots show original sample content in the local **Artifex Studio — Sample Showcase** project. The Audio Mixer image shows editable MIDI, not rendered audio.

**Art Studio — layered geometric landscape**

![Art Studio editing an original geometric landscape in the Sample Showcase project](screenshots/sample-art-editor.png)

**Audio Mixer — arranger and editable drum pattern**

![Audio Mixer showing a MIDI drum pattern in the Sample Showcase project](screenshots/sample-audio-arrangement.png)

### Appearance, Layouting and motion preferences
- Theme, accent, spacing, density, corner radius, and motion preferences are configurable and persist locally.
- Studio panels form a saved, resizable split tree with no fixed dock count or tab groups. Drag a panel onto another to stack it vertically, or use an edge to split; Art has an independent Canvas/Layers/Tool Options workspace.
- Proposals and project history appear in the History & Activity dock when populated. Reduced-motion preferences are respected.
- The frontend uses same-origin HTTP and WebSocket requests by default. Image/audio generation requires a connected backend WebSocket.

## 📦 Installation

### Quick Start
Pull requests targeting `main` run backend/frontend checks and cross-platform bundle smoke tests but do not publish. Successful pushes to `main` repeat those checks and publish numbered `v0.1.0-alpha.N` GitHub prereleases. `dev` pushes run validation only; manually dispatching this workflow on `dev` creates downloadable workflow artifacts but no release.

1. Download the Windows, Linux, or macOS ZIP from the [GitHub prereleases](https://github.com/Akshay0831/Artifex-Studio/releases) page.
2. Extract it into a user-writable folder and launch `ArtifexStudio.exe` on Windows or `ArtifexStudio` on macOS/Linux.
3. Open **http://127.0.0.1:8000** in your browser.

The bundles are unsigned portable application folders, not installers. Python and Node.js are not required to run them. Model weights and provider credentials are not bundled; see [Alpha limitations](#alpha-limitations).
The Linux alpha bundle uses CPU-only PyTorch to stay below GitHub's per-file release limit; CUDA acceleration is not included in that bundle.

### Build from source
1. Clone the repository.
2. Install Python 3.10–3.12 and Node.js/npm.
3. Run the platform setup script:
   - **Windows**: `setup-windows.bat`
   - **macOS**: `bash setup-macos.sh`
   - **Linux**: `bash setup-linux.sh`
4. Start the app:
   - **Windows**: `start-studio.bat`
   - **macOS/Linux**: `bash start-studio.sh`
5. Open **http://127.0.0.1:8000**. Do not open the built `index.html` directly.

### Requirements
- Python 3.10–3.12; Python 3.13 is not supported by the current NumPy constraint
- Node.js and npm (Node.js 20 is used in CI)
- Network access on first setup to install dependencies

## 🎯 Getting Started

1. Run setup once, then start the application using the platform launcher.
2. Open **http://127.0.0.1:8000**; the backend serves the production frontend build.
3. API documentation is available at **http://127.0.0.1:8000/docs**.

### Alpha limitations
- Provider-generated audio composition currently returns an explicit unavailable error; no production music-generation backend is configured. Local offline WAV preview/render is available for one selected track and zone.
- Audio-reference analysis, MIDI transcription, reference-conditioned image/audio generation, multi-user sharing/authorization, and training are not implemented.
- Local model support is limited to Ollama/LM Studio text inference for Art prompt refinement and scoped MIDI edits; local image generation and text-to-audio composition are not implemented.
- Scene-context extraction is also unavailable; the UI reports that state rather than returning sample metadata.
- Generation requests fail visibly when the WebSocket backend is disconnected. In-flight generation cannot currently be cancelled; the UI warns that server work may continue.
- API and local-model profiles are currently held in backend memory and are cleared when the backend restarts; profile persistence is not implemented.
- Image palette limits are applied to generated output; they do not condition the model or derive palettes from stored references.
- Editor state is autosaved by the local backend for the selected project and included in project bundles; without a selected project it is not persisted. Real-time multi-user collaboration is not implemented.
- Local project storage is not permission-controlled. Do not expose the server to an untrusted network.
- Native alpha bundles are unsigned and may trigger operating-system security warnings. Extract them to a user-writable location; project data is stored in the user's application-data directory.

## Project Structure

```
artifex-studio/
├── frontend/         # React/TypeScript application
├── backend/          # FastAPI services and tests
├── scripts/          # Deployment and utility scripts
└── docs/             # Documentation build output (ignored by Git)
```

### Core and extension boundaries

- `frontend/src/core` owns the extension contract/host, project persistence, shared project-reference workflows, settings, reusable controls, layout, and error boundaries, plus modality-neutral hooks and UI.
- `frontend/src/features/art` and `frontend/src/features/audio` own their views, controls, tool lookups, hooks, state defaults, and modality-specific proposal/analysis handlers. Art's controls own the in-app image-generation workflow. The backend `/api/tools` manifest/call contract is for external agents and advertises only implemented tools; it is not a second Art UI. Core dispatches through typed extension contracts rather than branching on image or audio state.
- `frontend/src/main.tsx` is the composition root. It registers the application extensions before initializing Core; Core does not import Art or Audio.
- Shared layout uses configurable spacing/density tokens. The Core dock workspace stores panel leaves and horizontal/vertical splits, migrates prior zone layouts, and removes empty split nodes when panels move.
- Core owns language selection, locale metadata, fallback, and shared strings. Art and Audio contribute editor-specific locale resources from their feature directories through the extension contract.
- Core and extension locale files use separate English schemas. Other locales may be partial and fall back to English; `npm run check:locales` validates each schema and rejects duplicate keys, unknown paths, unsupported locale codes, and non-string translations.

## Development

The project consists of a React/TypeScript frontend and Python backend.

### Frontend Setup
```bash
cd frontend
npm ci
npm run dev
```

### Backend Setup
After running the platform setup script, run these commands from `backend/` so the server uses the configured virtual environment (including its WebSocket dependencies):

- **Windows**: `..\.venv\Scripts\python.exe -m pip install -r requirements.txt`, then `..\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000`
- **macOS/Linux**: `../.venv/bin/python -m pip install -r requirements.txt`, then `../.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8000`

The frontend development server runs on port 3000 and the backend on port 8000. For source installs, run `python setup.py` from the repository root, then use the platform launcher above. Native release bundles are published on the GitHub prereleases page after a successful `main` workflow.

### Alpha validation
Run from the repository root after setting up the project virtual environment:

```powershell
# Windows
Push-Location backend
..\.venv\Scripts\python.exe -m compileall -q .
..\.venv\Scripts\python.exe -m pytest tests
Pop-Location
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
```

```bash
# macOS/Linux
(cd backend && ../.venv/bin/python -m compileall -q . && ../.venv/bin/python -m pytest tests)
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
```

## External agent and MCP integration

Artifex exposes provider-neutral external-agent endpoints for LLMs, harnesses,
and MCP-compatible clients:

- `GET /api/tools/manifest` describes the implemented tools and strict JSON
  schemas.
- `POST /api/tools/call` invokes an implemented tool by name.
- `POST /api/tools/mcp` accepts MCP-compatible JSON-RPC 2.0 methods
  `initialize`, `tools/list`, and `tools/call`.

The implemented tools are `image.generate`,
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
