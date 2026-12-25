import { validateScenePacket, safeParseJson } from './schema.js';

const RETRY_DELAYS = [900, 2200, 4200];
const ACK_TIMEOUT_MS = 8000;

let studioWindow = null;
let studioOrigin = '';
let listenersBound = false;
let logFn = () => {};
let ackFn = () => {};
let readyFn = () => {};
let timeoutFn = () => {};
let retryTimers = [];
let ackTimer = null;
let lastSentSceneId = '';
let pendingSceneId = '';
let lastPacket = null;
let lastTargetOrigin = '';

export function initBridgeSender({ onLog, onAck, onReady, onTimeout } = {}) {
  logFn = typeof onLog === 'function' ? onLog : () => {};
  ackFn = typeof onAck === 'function' ? onAck : () => {};
  readyFn = typeof onReady === 'function' ? onReady : () => {};
  timeoutFn = typeof onTimeout === 'function' ? onTimeout : () => {};
  if (listenersBound) return;
  window.addEventListener('message', handleMessage);
  listenersBound = true;
}

function clearDeliveryTimers() {
  for (const t of retryTimers) clearTimeout(t);
  retryTimers = [];
  if (ackTimer) {
    clearTimeout(ackTimer);
    ackTimer = null;
  }
}

function settlePending() {
  clearDeliveryTimers();
  pendingSceneId = '';
}

function armAckTimeout(sceneIdAtSend) {
  if (ackTimer) clearTimeout(ackTimer);
  ackTimer = setTimeout(() => {
    ackTimer = null;
    if (pendingSceneId !== sceneIdAtSend) return;
    clearDeliveryTimers();
    pendingSceneId = '';
    logFn(`No ACK for ${sceneIdAtSend} after ${Math.round(ACK_TIMEOUT_MS / 1000)}s. Check that Studio is open, this helper origin is allowed, or use Download JSON -> Studio "Import scene".`, 'warn');
    timeoutFn({ sceneId: sceneIdAtSend, origin: lastTargetOrigin });
  }, ACK_TIMEOUT_MS);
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
    // PING reply (Studio supports PING -> ACK ready). Not a packet delivery ACK.
    if (data.event_echo === 'PING' || data.status === 'ready') {
      readyFn({ origin: event.origin, raw: data });
      logFn(`Studio bridge responded: ready (${event.origin}).`, 'ok');
      return;
    }

    // Ignore stale ACKs from an earlier scene.
    if (data.scene_id && pendingSceneId && data.scene_id !== pendingSceneId) {
      logFn(`Ignored stale STUDIO_ACK for ${data.scene_id} (waiting for ${pendingSceneId}).`, 'warn');
      return;
    }

    const ok = data.status === 'loaded';
    if (ok || (pendingSceneId && data.scene_id === pendingSceneId)) settlePending();
    ackFn({
      ok,
      status: data.status || 'unknown',
      sceneId: data.scene_id || null,
      origin: event.origin,
      raw: data
    });
    const note = data.note ? ` [${data.note}]` : (data.replaced ? ' [replaced]' : '');
    logFn(`STUDIO_ACK received (${data.status || 'unknown'}) for ${data.scene_id || 'unknown scene'}${note}.`, ok ? 'ok' : 'warn');
    return;
  }

  if (data.event === 'STUDIO_NACK') {
    if (data.scene_id && pendingSceneId && data.scene_id !== pendingSceneId) {
      logFn(`Ignored stale STUDIO_NACK for ${data.scene_id}.`, 'warn');
      return;
    }
    settlePending();
    ackFn({
      ok: false,
      status: 'error',
      sceneId: data.scene_id || null,
      origin: event.origin,
      raw: data,
      error: data.error || 'Studio rejected packet'
    });
    logFn(`STUDIO_NACK: ${data.error || 'Studio rejected packet'}`, 'err');
    return;
  }

  if (data.event === 'STUDIO_READY') {
    readyFn({ origin: event.origin, raw: data });
    logFn(`Studio ready at ${event.origin}.`, 'ok');
    // Studio just finished loading while a send is pending: re-send the packet.
    if (pendingSceneId && lastPacket && studioWindow && !studioWindow.closed) {
      try {
        studioWindow.postMessage(lastPacket, lastTargetOrigin);
        logFn(`Studio announced ready — re-sent packet ${pendingSceneId}.`, 'ok');
        armAckTimeout(pendingSceneId);
      } catch { /* ignore */ }
    }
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

export function pingStudio({ studioUrl, studioOrigin: configuredOrigin }) {
  const url = (studioUrl || '').trim();
  if (!url) throw new Error('Studio URL is not set. Configure it in Settings.');

  const targetOrigin = normalizeOrigin(configuredOrigin || url);
  studioOrigin = targetOrigin;

  if (!studioWindow || studioWindow.closed) {
    studioWindow = window.open(url, 'stickmanStudio');
    if (!studioWindow) {
      throw new Error('Popup was blocked. Allow popups to ping Studio.');
    }
    logFn(`Opened studio window for PING (${targetOrigin}).`, 'ok');
  }

  const ping = {
    protocol: 'stickman-studio-bus',
    version: '1.0',
    event: 'PING',
    timestamp: new Date().toISOString()
  };
  studioWindow.postMessage(ping, targetOrigin);
  logFn(`PING sent to ${targetOrigin}. Waiting for Studio ready reply...`, 'warn');
  return { origin: targetOrigin };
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

  clearDeliveryTimers();

  // Send. We post to explicit origin (never *).
  studioWindow.postMessage(packet, targetOrigin);
  lastSentSceneId = String(packet.scene_id || '');
  pendingSceneId = lastSentSceneId;
  lastPacket = packet;
  lastTargetOrigin = targetOrigin;
  logFn(`Sent DIRECTOR_SCENE_READY (${packet.scene_id}) to ${targetOrigin}. Waiting for ACK...`, 'ok');

  // Receiver may still be loading right after open. Studio dedupes by scene_id,
  // so a few bounded retries are safe; they stop as soon as an ACK/NACK arrives.
  const sceneIdAtSend = lastSentSceneId;
  for (const delay of RETRY_DELAYS) {
    const t = setTimeout(() => {
      try {
        if (sceneIdAtSend !== lastSentSceneId || pendingSceneId !== sceneIdAtSend) return;
        if (studioWindow && !studioWindow.closed) {
          studioWindow.postMessage(packet, targetOrigin);
          logFn(`Retry: re-sent packet ${sceneIdAtSend} (still waiting for ACK).`, 'warn');
        }
      } catch { /* ignore */ }
    }, delay);
    retryTimers.push(t);
  }

  armAckTimeout(sceneIdAtSend);

  return { sceneId: packet.scene_id, targetOrigin, pending: true };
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
    origin: studioOrigin,
    pendingSceneId,
    retryCount: retryTimers.length
  };
}
