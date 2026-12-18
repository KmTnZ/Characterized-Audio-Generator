# Characterized Audio Generator

A browser-based, DeepSeek-powered music composition workbench. Describe a musical idea in natural language, receive a streamed sequence of typed composition events, and hear a procedural audio preview while the arrangement appears on a timeline.

## Current prototype

- DeepSeek streaming chat using `deepseek-reasoner` by default.
- NDJSON composition protocol: one validated JSON event per line.
- Browser Web Audio synthesis for bass, pads and simple percussion.
- Arrangement timeline, playback, seek and loop controls.
- Time-range selection and atomic region replacement for clip-focused revisions.
- Project JSON import/export, local autosave, a device-local project Library and one-step-per-generation undo snapshots.
- Interrupted generation checkpoints with automatic continuation on the next visit when the API key is available.
- Live event-by-event timeline updates and a direct audio-output test control.
- Typed event validation; model output is never executed as JavaScript or shell commands.

## Run

This is a static ES-module application. Serve the repository root over HTTP (for example, with any local static file server) or open the GitHub Pages deployment after Pages is enabled with the GitHub Actions source.

Configure a DeepSeek API key in **Settings**. The browser calls the DeepSeek API directly.

## API key and privacy

The key is not included in the repository. By default it is kept in the current browser session. The optional “Remember API key” setting stores it in that browser's local storage. Do not use that option on a shared device.

GitHub Pages is static hosting; it does not provide a private API proxy. A browser-side key can be inspected by the device owner and requests depend on the provider allowing browser-origin access. A later production deployment should use a small server-side proxy with rate limits and secret storage.

## Composition protocol

The model streams newline-delimited JSON (NDJSON). Each complete line is parsed, validated and applied independently. Supported event types are:

- `project`: project name, tempo and duration.
- `section`: named arrangement section.
- `note`: timed bass, drum or pad event.
- `automation`: master gain automation.
- `region_replace`: atomically replace notes and sections inside a time range.
- `complete`: mark the end of a composition.

The saved project is ordinary versioned JSON. NDJSON is only the streaming transport format.

## Safety and scope

The agent can only emit the typed musical event schema. It cannot run arbitrary code, access the filesystem, or change repository files. Project backups are currently browser-local autosaves, Library entries and downloadable JSON exports. In-progress task checkpoints are also stored locally so a later visit can continue from the last saved arrangement. Repository-level file editing and more advanced undo/backup workflows require a separately permissioned backend.

## Development checks

```sh
npm test
npm run check
```

The current audio engine is a procedural preview engine, not a full sample-based or wavetable synthesizer. Advanced Dubstep sound design (wavetable import, multiband distortion, modulation routing, resampling and detailed automation) is a planned next stage.
