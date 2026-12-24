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

## Trend collector

- Workflow: `.github/workflows/collect-trends.yml`
- Schedule: every 3 hours (`0 */3 * * *`) + manual dispatch
- Script: `python scripts/collect_trends.py`
- Sources: Google Trends RSS (multiple regions: TZ/KE/NG/ZA/US/GB/IN/CA/AU), BBC (Swahili/World/Technology), Al Jazeera, Hacker News, Reddit (World News/Technology), and optional YouTube trending when `YOUTUBE_API_KEY` secret is set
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
