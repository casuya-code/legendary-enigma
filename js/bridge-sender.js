import { validateScenePacket, safeParseJson } from './schema.js';

let studioWindow = null;
let studioOrigin = '';
let listenersBound = false;
let logFn = () => {};
let ackFn = () => {};
let retryTimer = null;
let lastSentSceneId = '';

export function initBridgeSender({ onLog, onAck }) {
  logFn = typeof onLog === 'function' ? onLog : () => {};
  ackFn = typeof onAck === 'function' ? onAck : () => {};
  if (listenersBound) return;
  window.addEventListener('message', handleMessage);
  listenersBound = true;
}

function handleMessage(event) {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.protocol !== 'stickman-studio-bus') return;

  // Only accept from configured studio origin (strict).
  if (!studioOrigin) {
    logFn('Received studio message but no studio origin is configured. Ignored.', 'warn');
    return;
  }
  if (event.origin !== studioOrigin) {
    logFn(`Ignored message from unexpected origin: ${event.origin}`, 'warn');
    return;
  }

  if (data.version !== '1.0') {
    logFn(`Ignored message with unsupported version: ${String(data.version)}`, 'warn');
    return;
  }

  if (data.event === 'STUDIO_ACK') {
    ackFn({
      ok: data.status === 'loaded',
      status: data.status || 'unknown',
      sceneId: data.scene_id || null,
      origin: event.origin,
      raw: data
    });
    logFn(`STUDIO_ACK received (${data.status || 'unknown'}) for ${data.scene_id || 'unknown scene'}.`, data.status === 'loaded' ? 'ok' : 'warn');
    return;
  }

  if (data.event === 'STUDIO_NACK') {
    ackFn({ ok: false, status: 'error', sceneId: data.scene_id || null, origin: event.origin, raw: data, error: data.error || 'Studio rejected packet' });
    logFn(`STUDIO_NACK: ${data.error || 'Studio rejected packet'}`, 'err');
    return;
  }

  if (data.event === 'STUDIO_READY') {
    logFn(`Studio ready at ${event.origin}.`, 'ok');
    return;
  }

  logFn(`Ignored studio event: ${String(data.event)}`, 'warn');
}

export function openStudio(studioUrl) {
  const url = (studioUrl || '').trim();
  if (!url) throw new Error('Studio URL is not set. Configure it in Settings.');
  const origin = normalizeOrigin(url);
  studioOrigin = origin;
  studioWindow = window.open(url, 'stickmanStudio');
  if (!studioWindow) {
    throw new Error('Popup was blocked. Allow popups or use Download JSON fallback.');
  }
  logFn(`Opened studio window (${origin}).`, 'ok');
  return { window: studioWindow, origin };
}

export function sendScenePacket({ packetJson, studioUrl, studioOrigin: configuredOrigin }) {
  const url = (studioUrl || '').trim();
  if (!url) throw new Error('Studio URL is not set. Configure it in Settings.');

  const targetOrigin = normalizeOrigin(configuredOrigin || url);
  studioOrigin = targetOrigin;

  const parsed = safeParseJson(packetJson);
  if (!parsed.ok) throw new Error(`Packet JSON is invalid: ${parsed.error}`);
  const packet = parsed.value;

  const validation = validateScenePacket(packet);
  if (!validation.ok) {
    throw new Error(`Packet failed validation: ${validation.errors[0]}`);
  }

  // Use existing window ref if still open, otherwise open.
  if (!studioWindow || studioWindow.closed) {
    studioWindow = window.open(url, 'stickmanStudio');
    if (!studioWindow) {
      throw new Error('Popup was blocked. Allow popups or use Download JSON fallback.');
    }
    logFn(`Opened studio window (${targetOrigin}).`, 'ok');
  }

  // Send. We post to explicit origin (never *).
  studioWindow.postMessage(packet, targetOrigin);
  lastSentSceneId = String(packet.scene_id || '');
  logFn(`Sent DIRECTOR_SCENE_READY (${packet.scene_id}) to ${targetOrigin}. Waiting for ACK...`, 'ok');

  // A gentle nudge: some receivers may not be ready immediately after open.
  // We do a second send after a short delay; receiver must dedupe by scene_id.
  if (retryTimer) clearTimeout(retryTimer);
  const sceneIdAtSend = lastSentSceneId;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    try {
      if (sceneIdAtSend !== lastSentSceneId) return; // a newer packet was sent
      if (studioWindow && !studioWindow.closed) {
        studioWindow.postMessage(packet, targetOrigin);
        logFn('Re-sent packet (delivery retry for boot timing).', 'warn');
      }
    } catch { /* ignore */ }
  }, 1500);

  return { sceneId: packet.scene_id, targetOrigin };
}

export function normalizeOrigin(urlOrOrigin) {
  const value = (urlOrOrigin || '').trim();
  if (!value) throw new Error('Studio URL/origin is empty.');
  let u;
  try {
    u = new URL(value);
  } catch {
    // maybe they passed just origin without scheme; try https
    try { u = new URL('https://' + value); }
    catch { throw new Error(`Invalid studio URL/origin: ${value}`); }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Studio origin must be http or https.');
  }
  return u.origin;
}

export function getBridgeState() {
  return {
    hasWindow: !!(studioWindow && !studioWindow.closed),
    origin: studioOrigin
  };
}
