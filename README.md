# AEGIS MK-85

AEGIS MK-85 is a browser based spatial HUD rendered with WebGL2.
It is a streaming Gemini client with local audio controls.

## Stack

Vite, TypeScript, Three.js, and the Web Audio API.

## Run locally

```sh
npm install
npm run dev
```

No `.env` file is required. Enter the Gemini API key in the Security Vault; the browser stores it in local storage.

## Native hand-tracking daemon

The optional local 2-hand MediaPipe WebSocket daemon (`ws://127.0.0.1:8765/v1/stream`) lives in `daemon/` and uses `uv` (Python 3.12–3.13):

```sh
npm run daemon:setup
npm run daemon
```

Run daemon unit tests with:

```sh
uv run --directory daemon pytest
```

### NixOS

PyPI `manylinux` wheels (`numpy`, `opencv-python-headless`, `mediapipe`) dynamically link against `libstdc++.so.6` and related system libraries that are not exposed globally on NixOS.

Use the included `flake.nix` dev shell (provides `nodejs`, `uv`, `python313`, `UV_PYTHON_PREFERENCE=only-system`, and `LD_LIBRARY_PATH` with `stdenv.cc.cc.lib`, `zlib`, `glib`, `libglvnd`, `libxcb`, `libx11`, `libxext`, `libsm`, and `libice`):

```sh
nix develop
npm run daemon:setup
npm run daemon
```

Alternatively, enable `programs.nix-ld` in `/etc/nixos/configuration.nix` with the same shared libraries (`stdenv.cc.cc.lib`, `zlib`, `glib`, `libglvnd`, `libxcb`, `libx11`, `libxext`, `libsm`, `libice`) to run `uv` outside `nix develop`.

## Source layout

- `src/gl/` contains the scene, hologram shaders, and post-processing pipeline.
- `src/services/` contains browser storage, API communication, hand-tracking transport, and audio.
- `src/ui/`, `src/styles/`, `src/workers/`, and `src/types/` contain interface components, styles, Web Workers, and shared types.
- `daemon/` contains the local Python 2-hand MediaPipe WebSocket daemon (`aegis_hand_daemon`).
