# Animationhelper

Separate helper app for the 2D Stickman Animation Studio.

It does three jobs:
- **Part A (collector):** GitHub Actions + Python fetch public trend signals every 3 hours and publish `data/trends_cache.json`.
- **Part B (director coach):** static web UI that reads the cache, builds a deep director prompt, and generates/validates a scene packet (Gemini key mode or no-key copy/paste mode).
- **Part C (bridge sender):** sends the validated packet to the studio via `window.postMessage` and waits for `STUDIO_ACK` (with JSON download/copy fallback).

The studio stays separate. It should only receive/import packets.

## Project layout

```text
.github/workflows/collect-trends.yml   # scheduled collector
scripts/collect_trends.py              # RSS/trend collector
scripts/requirements.txt
data/trends_cache.json                 # published trend cache
data/trends_previous.json              # previous scores (velocity)
index.html                             # tech UI
css/app.css
js/                                 # UI + schema + bridge sender
scene-packet.schema.json               # shared packet contract
```

## Run the UI locally

Serve the folder with any static server (so `fetch()` can load `data/trends_cache.json`):

```powershell
npx serve .
```

Or open with any static host. Then:
1. Click **Refresh cache**.
2. Select a trend.
3. Build prompt / generate with Gemini / paste JSON.
4. Validate JSON.
5. Set Studio URL + origin in Settings and click **Send to Studio**.

### UI highlights
- **Trend Radar (Part A):** filter, sort by **Top score / Collector rank / Velocity**, score bars, top-3 rank accents, and live cache age/source stats.
- **Director Coach (Part B):** step strip, prompt builder, Gemini generation (browser key or Vercel env), sample packet, and schema validation.
- **Studio Bridge (Part C):** delivery log, ACK state pill, packet summary, download/copy fallbacks.
- **Live pipeline rail:** Collect → Direct → Send steps light up as the workflow progresses.
- **Keyboard shortcuts:** `Ctrl/Cmd + Enter` in the trend context or creative brief builds the prompt; `Ctrl/Cmd + Enter` in the packet JSON validates it.
- Default Studio target is `https://flipbook-studio-orpin.vercel.app/` (editable in Settings).

### Studio bridge behavior
- **Ping Studio** checks the handshake before sending a packet; a fresh Studio load also announces `STUDIO_READY` to the opener.
- Sends retry at 0.9s / 2.2s / 4.2s only until an `ACK`/`NACK` arrives (Studio dedupes by `scene_id`), then time out after 8s with a fallback hint.
- Stale ACKs, unrelated origins, and unknown protocol versions are ignored and logged.
- Delivery states: `sent` → `acked` / `error` / `timeout`, mirrored in the ACK pill, summary card, and pipeline rail.

### Known Studio receiver limits

These are Studio-side gaps (not fixed from this repo); the helper validates packets before sending so Studio never receives malformed timelines:
- Studio applies **FPS, camera keys, and captions** from a packet, and only extends frame count (never trims or changes scene duration/audio offsets).
- `keyframes`, `props`, `sfx_keys`, and per-beat camera/zoom cues are stored as scene metadata (`directorPacket`, `directorBeats`, `directorSfxKeys`) but are **not rendered**, and they are not included in the project save format, so they are lost after save/reload.
- Studio's envelope check is shallow (protocol/version/event/scene_id/timestamp only); deep validation happens only here in the helper.
- Studio dedupes by `scene_id` permanently (last 200), so sending an edited packet with the same `scene_id` is ACKed as duplicate and ignored; regenerate the packet to get a new ID.
- Studio has no UI for its origin allowlist (hardcoded + `localStorage` key `stickman_bridge_allowed_origins`).

## Trend collector

- Workflow: `.github/workflows/collect-trends.yml`
- Schedule: every 3 hours (`0 */3 * * *`) + manual dispatch
- Script: `python scripts/collect_trends.py`
- Sources: Google Trends RSS (multiple regions: TZ/KE/NG/ZA/US/GB/IN/CA/AU), BBC (Swahili/World/Technology), Al Jazeera, Hacker News, TechCrunch, ESPN, and optional YouTube trending when `YOUTUBE_API_KEY` secret is set
- Safety: per-source failures do not fail the whole run; last good cache is not overwritten by empty/bad output; commits only on content change with `[skip ci]`

Manual local run:

```powershell
python -m pip install -r scripts/requirements.txt
python scripts/collect_trends.py
```

## Gemini key policy

- No key required for trend collection.
- Gemini key is optional (Mode A). If provided, it is stored only in browser `localStorage` and used for direct browser calls.
- Mode B (no-key): copy the generated director prompt into Gemini/ChatGPT manually and paste back the JSON.
- Vercel/server mode: set `GEMINI_API_KEY` in Vercel Project Settings → Environment Variables. The app will use `/api/generate` (server-side) when no browser key is set.

## Deploy (Vercel)

1. Import this repo into Vercel (Framework Preset: **Other**, no build command required).
2. Add Environment Variable: `GEMINI_API_KEY` (and optional `GEMINI_MODEL`).
3. Deploy. The static UI is served from the project root and Gemini generation is handled by `api/generate.mjs`.

## Bridge contract (sender side)

The helper sends:

```json
{
  "protocol": "stickman-studio-bus",
  "version": "1.0",
  "event": "DIRECTOR_SCENE_READY",
  "scene_id": "...",
  "timestamp": "...",
  "source_trend": {},
  "deep_direction": {},
  "timeline_payload": {}
}
```

It expects an ACK from the studio:

```json
{
  "protocol": "stickman-studio-bus",
  "version": "1.0",
  "event": "STUDIO_ACK",
  "scene_id": "...",
  "status": "loaded",
  "timestamp": "..."
}
```

Rules:
- Send with explicit target origin (never `*`).
- Studio must validate origin + schema before importing.
- `scene_id` is used for idempotency.

## Notes

- This repo is intentionally separate from the studio codebase.
- The studio-side receiver/import hook is implemented in the studio repo (`js/studio-bridge.js` / import handler), not here.
- `scene-packet.schema.json` is the shared contract reference. Keep it in sync with the studio receiver.
