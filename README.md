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

## Source layout

- `src/gl/` contains the scene and post-processing pipeline.
- `src/services/` contains browser storage, API communication, and audio.
- `src/ui/`, `src/styles/`, `src/workers/`, and `src/types/` contain interface components, styles, the streaming worker, and shared types.
