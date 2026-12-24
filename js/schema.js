const RIG_IDS = new Set([
  'head','neck','spineCtrl','hip',
  'lSh','rSh','lEl','rEl','lHa','rHa',
  'lKn','rKn','lFo','rFo'
]);
const POLE_IDS = new Set(['lEl','rEl','lKn','rKn']);

export function getRigIds() { return Array.from(RIG_IDS); }
export function getPoleIds() { return Array.from(POLE_IDS); }

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isStr(v) { return typeof v === 'string' && v.trim().length > 0; }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function isInt(v) { return Number.isInteger(v); }

export function validateScenePacket(packet) {
  const errors = [];
  const warnings = [];

  if (!isObj(packet)) return { ok: false, errors: ['Packet must be a JSON object.'], warnings };

  if (packet.protocol !== 'stickman-studio-bus') errors.push('protocol must be "stickman-studio-bus".');
  if (packet.version !== '1.0') errors.push('version must be "1.0".');
  if (packet.event !== 'DIRECTOR_SCENE_READY') errors.push('event must be "DIRECTOR_SCENE_READY".');
  if (!isStr(packet.scene_id)) errors.push('scene_id is required.');
  if (!isStr(packet.timestamp)) errors.push('timestamp is required (ISO-8601).');
  else if (Number.isNaN(Date.parse(packet.timestamp))) errors.push('timestamp must be a valid ISO-8601 date.');

  // source_trend
  if (!isObj(packet.source_trend)) {
    errors.push('source_trend must be an object.');
  } else {
    const t = packet.source_trend;
    if (!isStr(t.id)) errors.push('source_trend.id is required.');
    if (!isStr(t.title)) errors.push('source_trend.title is required.');
    if (!isStr(t.region)) errors.push('source_trend.region is required.');
    if (!isNum(t.score)) errors.push('source_trend.score must be a number.');
  }

  // deep_direction
  if (!isObj(packet.deep_direction)) {
    errors.push('deep_direction must be an object.');
  } else {
    const d = packet.deep_direction;
    if (!isStr(d.visual_metaphor)) errors.push('deep_direction.visual_metaphor is required.');
    if (!isStr(d.hook_psychology)) errors.push('deep_direction.hook_psychology is required.');

    if (!Array.isArray(d.beats)) {
      errors.push('deep_direction.beats must be an array of 4 beats.');
    } else {
      if (d.beats.length !== 4) errors.push(`deep_direction.beats must have exactly 4 beats (got ${d.beats.length}).`);
      d.beats.forEach((b, i) => {
        const p = `beats[${i}]`;
        if (!isObj(b)) { errors.push(`${p} must be an object.`); return; }
        if (!isInt(b.beat)) errors.push(`${p}.beat must be an integer.`);
        else if (b.beat !== i + 1) errors.push(`${p}.beat must be ${i + 1}.`);
        if (!isStr(b.name)) errors.push(`${p}.name is required.`);
        if (!Array.isArray(b.frames) || b.frames.length !== 2 || !b.frames.every(isInt)) {
          errors.push(`${p}.frames must be [startFrame, endFrame] integers.`);
        } else {
          const [s, e] = b.frames;
          if (s < 0 || e < 0) errors.push(`${p}.frames must be >= 0.`);
          if (e < s) errors.push(`${p}.frames end must be >= start.`);
        }
        if (!isStr(b.action_detail)) errors.push(`${p}.action_detail is required.`);
        if (!isStr(b.rig_cues)) errors.push(`${p}.rig_cues is required.`);
        if (!isObj(b.camera) || !isNum(b.camera.zoom) || !isNum(b.camera.shake)) {
          errors.push(`${p}.camera must be { zoom:number, shake:number }.`);
        } else {
          if (b.camera.zoom <= 0 || b.camera.zoom > 3) warnings.push(`${p}.camera.zoom is unusual (${b.camera.zoom}).`);
          if (b.camera.shake < 0) errors.push(`${p}.camera.shake must be >= 0.`);
        }
        if (!Array.isArray(b.sfx)) {
          errors.push(`${p}.sfx must be an array.`);
        } else {
          b.sfx.forEach((sfx, j) => {
            if (!isObj(sfx) || !isInt(sfx.frame) || sfx.frame < 0 || !isStr(sfx.cue)) {
              errors.push(`${p}.sfx[${j}] must be { frame:int>=0, cue:string }.`);
            }
          });
        }
      });
      // continuity check
      if (d.beats.length === 4 && d.beats.every(b => isObj(b) && Array.isArray(b.frames) && b.frames.length === 2)) {
        const ranges = d.beats.map(b => b.frames);
        if (ranges[0][0] !== 0) warnings.push('Beat 1 should start at frame 0.');
        for (let i = 1; i < ranges.length; i++) {
          if (isInt(ranges[i][0]) && isInt(ranges[i-1][1]) && ranges[i][0] > ranges[i-1][1] + 1) {
            warnings.push(`Gap between beat ${i} and ${i+1} (${ranges[i-1][1]} -> ${ranges[i][0]}).`);
          }
        }
      }
    }

    if (!isObj(d.cover_blueprint)) {
      errors.push('deep_direction.cover_blueprint is required.');
    } else {
      const c = d.cover_blueprint;
      if (!isInt(c.best_frame) || c.best_frame < 0) errors.push('cover_blueprint.best_frame must be an integer >= 0.');
      if (!isStr(c.headline)) errors.push('cover_blueprint.headline is required.');
      if (!Array.isArray(c.aspect_ratios) || c.aspect_ratios.length === 0 || !c.aspect_ratios.every(isStr)) {
        errors.push('cover_blueprint.aspect_ratios must be a non-empty string array.');
      }
    }
  }

  // timeline_payload
  if (!isObj(packet.timeline_payload)) {
    errors.push('timeline_payload must be an object.');
  } else {
    const tl = packet.timeline_payload;
    if (tl.fps !== 24) errors.push('timeline_payload.fps must be 24.');
    if (!isInt(tl.total_frames) || tl.total_frames < 240 || tl.total_frames > 288) {
      errors.push('timeline_payload.total_frames must be an integer between 240 and 288.');
    }
    for (const key of ['props','keyframes','camera_keys','sfx_keys']) {
      if (!Array.isArray(tl[key])) errors.push(`timeline_payload.${key} must be an array.`);
    }
    if (Array.isArray(tl.props)) {
      tl.props.forEach((p, i) => {
        if (!isObj(p)) { errors.push(`props[${i}] must be an object.`); return; }
        if (!isStr(p.id)) errors.push(`props[${i}].id is required.`);
        if (p.spawn_frame !== undefined && (!isInt(p.spawn_frame) || p.spawn_frame < 0)) {
          errors.push(`props[${i}].spawn_frame must be an integer >= 0 when present.`);
        }
      });
    }
    if (Array.isArray(tl.keyframes)) {
      tl.keyframes.forEach((k, i) => {
        if (!isObj(k)) { errors.push(`keyframes[${i}] must be an object.`); return; }
        if (!isInt(k.frame) || k.frame < 0) errors.push(`keyframes[${i}].frame must be an integer >= 0.`);
        if (isInt(tl.total_frames) && isInt(k.frame) && k.frame > tl.total_frames) {
          errors.push(`keyframes[${i}].frame (${k.frame}) exceeds total_frames (${tl.total_frames}).`);
        }
        if (k.pose !== undefined && !isStr(k.pose)) errors.push(`keyframes[${i}].pose must be a string when present.`);
        if (k.joints !== undefined && !isObj(k.joints)) errors.push(`keyframes[${i}].joints must be an object when present.`);
        if (isObj(k.joints)) {
          for (const jid of Object.keys(k.joints)) {
            if (!RIG_IDS.has(jid) && jid !== 'lHand' && jid !== 'rHand') {
              warnings.push(`keyframes[${i}].joints uses unknown id "${jid}".`);
            }
          }
        }
      });
    }
    if (Array.isArray(tl.camera_keys)) {
      tl.camera_keys.forEach((k, i) => {
        if (!isObj(k) || !isInt(k.frame)) errors.push(`camera_keys[${i}] must be { frame:int, ... }.`);
        if (isObj(k) && isInt(tl.total_frames) && isInt(k.frame) && k.frame > tl.total_frames) {
          errors.push(`camera_keys[${i}].frame (${k.frame}) exceeds total_frames (${tl.total_frames}).`);
        }
        if (isObj(k) && k.zoom !== undefined && !isNum(k.zoom)) errors.push(`camera_keys[${i}].zoom must be a number.`);
        if (isObj(k) && k.shake !== undefined && !isNum(k.shake)) errors.push(`camera_keys[${i}].shake must be a number.`);
      });
    }
    if (Array.isArray(tl.sfx_keys)) {
      tl.sfx_keys.forEach((k, i) => {
        if (!isObj(k) || !isInt(k.frame) || !isStr(k.cue)) errors.push(`sfx_keys[${i}] must be { frame:int, cue:string }.`);
        if (isObj(k) && isInt(tl.total_frames) && isInt(k.frame) && k.frame > tl.total_frames) {
          errors.push(`sfx_keys[${i}].frame (${k.frame}) exceeds total_frames (${tl.total_frames}).`);
        }
      });
    }
  }

  // cross checks
  if (isObj(packet.deep_direction) && Array.isArray(packet.deep_direction.beats) && isObj(packet.timeline_payload) && isInt(packet.timeline_payload.total_frames)) {
    const total = packet.timeline_payload.total_frames;
    const lastEnd = packet.deep_direction.beats
      .map((b) => (isObj(b) && Array.isArray(b.frames) ? b.frames[1] : null))
      .filter((v) => isInt(v))
      .pop();
    if (isInt(lastEnd) && lastEnd > total) {
      errors.push(`Last beat frame (${lastEnd}) exceeds timeline_payload.total_frames (${total}).`);
    }
    if (isInt(lastEnd) && lastEnd !== total) {
      errors.push(`Last beat frame (${lastEnd}) must equal timeline_payload.total_frames (${total}).`);
    }
    packet.deep_direction.beats.forEach((b, i) => {
      if (!isObj(b) || !Array.isArray(b.frames) || b.frames.length !== 2) return;
      const [s, e] = b.frames;
      if (isInt(s) && s > total) errors.push(`beats[${i}].frames start (${s}) exceeds total_frames (${total}).`);
      if (isInt(e) && e > total) errors.push(`beats[${i}].frames end (${e}) exceeds total_frames (${total}).`);
    });
    const best = packet.deep_direction.cover_blueprint && packet.deep_direction.cover_blueprint.best_frame;
    if (isInt(best) && best > total) {
      errors.push(`cover_blueprint.best_frame (${best}) exceeds total_frames (${total}).`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function safeParseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
