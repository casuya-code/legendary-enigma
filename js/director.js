import { getRigIds } from './schema.js';
import { slug } from './trends.js';

export function buildSceneId(trendTitle) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  const base = slug(trendTitle || 'scene').slice(0, 28);
  return `scene-${base}-${stamp}`;
}

export function buildDirectorPrompt({ trend, creativeBrief, used, mode, plan = {}, evidence = {} }) {
  const rigIds = getRigIds().join(', ');
  const usedTrends = (used?.trends || []).slice(0, 30).join(', ') || '(none)';
  const usedProps = (used?.props || []).slice(0, 40).join(', ') || '(none)';
  const trendLine = trend
    ? `Selected trend: "${trend.title}" (id: ${trend.id}, region: ${trend.region || 'GLOBAL'}, score: ${trend.score ?? 0}, velocity: ${trend.velocity ?? 0}, source: ${trend.source || 'unknown'})\nSnippet: ${trend.snippet || '(none)'}`
    : 'Selected trend: (manual / none provided)';
  const evidenceLines = [];
  if (evidence.sourceUrl) evidenceLines.push(`Source URL: ${evidence.sourceUrl}`);
  if (evidence.collectedAt) evidenceLines.push(`Collected/seen: ${evidence.collectedAt}`);
  if (evidence.sources && evidence.sources.length) evidenceLines.push(`Sources: ${evidence.sources.join(' | ')}`);
  if (evidence.confidence) evidenceLines.push(`Evidence confidence: ${evidence.confidence}`);
  if (evidence.notes) evidenceLines.push(`Evidence notes: ${evidence.notes}`);
  const evidenceBlock = evidenceLines.length ? evidenceLines.join('\n') : 'No extra evidence provided (use the selected trend context carefully; do not invent facts).';
  const briefLine = creativeBrief && creativeBrief.trim() ? creativeBrief.trim() : '(none)';
  const planBlock = [
    `Audience question: ${plan.audienceQuestion || '(not specified)'}`,
    `One-sentence premise: ${plan.premise || '(not specified)'}`,
    `Hook (first 2 seconds): ${plan.hook || '(not specified)'}`,
    `Ending/payoff: ${plan.payoff || '(not specified)'}`,
    `Format/length: ${plan.format || '9:16 short, 10-12 seconds (240-288 frames @ 24fps)'}`,
    `Visual moments/props/roles: ${plan.visuals || '(not specified)'}`,
    `Fit checks: ${plan.fitSummary || '(not specified)'}`,
    `Factual/source notes: ${plan.sourceNotes || '(none; if facts are uncertain, keep claims generic and label imagined parts as fiction in the concept)'}`
  ].join('\n');

  return `You are the Head Director & Producer for KILL CRITICS: DONYO Series (YouTube Stickman Animation Studio).
Your job: turn everyday mysteries, financial/digital truths, and trending stories into entertaining, high-retention 2D stickman animation scene packets featuring Sticky, Critic, Fact, and Shadow.

## 1) Trend evidence (traceable)
${trendLine}
${evidenceBlock}

## 2) Idea plan (must follow)
${planBlock}
Extra creative constraints: ${briefLine}

## 3) Decision rules (use these before choosing the angle)
- Answer: what are people paying attention to right now, and why?
- Choose an angle that fits a stickman channel and is worth making now.
- Prefer ideas with growing/timely interest, clear audience fit, strong story potential, strong visual potential, fresh angle, feasible effort, and trustworthy evidence.
- If evidence is weak, avoid fake certainty; make the concept entertaining without presenting unsupported claims as facts.

ANTI-REPETITION (do not repeat these trend metaphors, gags, or props):
- used_trends: ${usedTrends}
- used_props: ${usedProps}

STUDIO CONSTRAINTS (must follow exactly):
- FPS: 24
- Total length: 240-288 frames (10-12 seconds)
- 4 beats in order: Hook, Escalation, Climax, Punchline/Loop
- Each beat has frames [startFrame, endFrame] (integers, contiguous coverage from 0 to total_frames)
- Use real rig IDs only: ${rigIds}
- Pole keys (IK pole targets) allowed: lEl, rEl, lKn, rKn
- Pose/prop IDs must be plausible studio IDs (snake_case strings); include them explicitly.
- Include IK foot-pinning cues, pole-flip cues when needed, pose transitions, hand-socket prop cues.
- Include hitstop cues (3-5 frames) at impact moments.
- Include camera zoom/shake cues and frame-exact SFX markers.
- Output must be VALID JSON only. No markdown, no commentary.

REQUIRED CREATIVE LAYERS (embed in the packet content):
1) Visual metaphor & hook psychology: map the trend to a physical prop/enemy/UI metaphor and explain why the first 2 seconds stop scroll.
2) Story choreography (24 FPS, 240-288): setup -> problem/escalation -> climax -> payoff/loop, with anticipation, smear, follow-through.
3) 12-joint rig & FX instructions: use actual rig IDs, poses, props, IK foot pinning, pole flips, transitions, hand-socket props, hitstop (3-5 frames), camera zoom/shake.
4) Audio & cover blueprint: frame-exact SFX markers, best cover frame, 3-5 word headline, 9:16 and 4:5.

RETURN THIS EXACT JSON SHAPE:
{
  "protocol": "stickman-studio-bus",
  "version": "1.0",
  "event": "DIRECTOR_SCENE_READY",
  "scene_id": "${buildSceneId(trend?.title)}",
  "timestamp": "${new Date().toISOString()}",
  "source_trend": { "id": ${JSON.stringify(trend?.id || 'manual')}, "title": ${JSON.stringify(trend?.title || 'Manual trend')}, "region": ${JSON.stringify(trend?.region || 'GLOBAL')}, "score": ${Number.isFinite(Number(trend?.score)) ? Number(trend.score) : 0} },
  "deep_direction": {
    "visual_metaphor": "...",
    "hook_psychology": "...",
    "beats": [
      { "beat": 1, "name": "The Hook", "frames": [0, 60], "action_detail": "...", "rig_cues": "...", "camera": { "zoom": 1.15, "shake": 0 }, "sfx": [{ "frame": 18, "cue": "whoosh" }] },
      { "beat": 2, "name": "Escalation", "frames": [61, 132], "action_detail": "...", "rig_cues": "...", "camera": { "zoom": 1.0, "shake": 2 }, "sfx": [{ "frame": 90, "cue": "impact" }] },
      { "beat": 3, "name": "Climax", "frames": [133, 204], "action_detail": "...", "rig_cues": "...", "camera": { "zoom": 1.2, "shake": 5 }, "sfx": [{ "frame": 150, "cue": "hitstop" }] },
      { "beat": 4, "name": "Punchline/Loop", "frames": [205, 240], "action_detail": "...", "rig_cues": "...", "camera": { "zoom": 1.0, "shake": 0 }, "sfx": [{ "frame": 220, "cue": "pop" }] }
    ],
    "cover_blueprint": { "best_frame": 150, "headline": "3-5 WORDS", "aspect_ratios": ["9:16", "4:5"] }
  },
  "timeline_payload": {
    "fps": 24,
    "total_frames": 240,
    "props": [
      { "id": "prop_name", "type": "image_or_shape", "label": "Human label", "spawn_frame": 0 }
    ],
    "keyframes": [
      { "frame": 0, "pose": "pose_id", "joints": { "lHa": { "x": 0, "y": 0 } }, "note": "hook pose" }
    ],
    "camera_keys": [
      { "frame": 0, "zoom": 1.15, "shake": 0 }
    ],
    "sfx_keys": [
      { "frame": 18, "cue": "whoosh" }
    ]
  }
}

Rules:
- JSON only.
- total_frames must equal the last beat end frame.
- All frame numbers must be within 0..total_frames.
- sfx_keys should include the important SFX from beats (frame-exact).
- keyframes/camera_keys/sfx_keys must be concrete and usable.
- Keep headline short (3-5 words).`;
}

export function buildIdeaPlanPrompt({ trend, evidence = {}, channelLearnings = '' }) {
  const trendLine = trend
    ? `Selected trend: "${trend.title}" (id: ${trend.id}, region: ${trend.region || 'GLOBAL'}, score: ${trend.score ?? 0}, velocity: ${trend.velocity ?? 0}, source: ${trend.source || 'unknown'})
Snippet: ${trend.snippet || '(none)'}`
    : 'Selected trend: (manual / none provided)';
  const evidenceLines = [];
  if (evidence.sourceUrl) evidenceLines.push('Source URL: ' + evidence.sourceUrl);
  if (evidence.collectedAt) evidenceLines.push('Collected/seen: ' + evidence.collectedAt);
  if (evidence.sources && evidence.sources.length) evidenceLines.push('Sources: ' + evidence.sources.join(' | '));
  if (evidence.confidence) evidenceLines.push('Evidence confidence: ' + evidence.confidence);
  if (evidence.notes) evidenceLines.push('Evidence notes: ' + evidence.notes);
  const evidenceBlock = evidenceLines.length ? evidenceLines.join('\n') : 'No extra evidence provided.';
  return `You are an Idea Generation Manager for a short-form stickman animation channel.
Your job: fill the idea-planning gaps for the selected trend. Be specific, practical, and honest about uncertainty.

## Trend evidence
${trendLine}
${evidenceBlock}
${channelLearnings ? '\n## Channel learnings\n' + channelLearnings : ''}

## What to produce
Return VALID JSON only (no markdown). Use this exact shape:
{
  "audience_question": "What viewers are curious about (one clear question)",
  "premise": "One-sentence episode premise",
  "hook": "First 2 seconds visual/question",
  "payoff": "Ending answer/twist/loop",
  "format": "e.g. 9:16 short, 10-12s, 24fps, caption language/style",
  "visuals": "Stickman roles, props, setting, 3-5 visual moments",
  "extra_direction": "Tone/language/constraints/factual caution",
  "fit": { "growing": true, "audience": true, "story": true, "visual": true, "trust": false },
  "why_now": "Short reason this is worth making now",
  "risk_note": "What to verify / what is uncertain"
}

Rules:
- Make it a stickman-friendly visual story (clear setup -> escalation -> payoff).
- If evidence is weak, set fit.trust to false and add a risk_note.
- Do not invent facts; if uncertain, keep claims generic.
- Keep it producible in 10-12 seconds.
`;
}

export async function generateWithGemini({ apiKey, model, prompt }) {
  const m = (model || 'gemini-3.5-flash-lite').trim();
  const key = (apiKey || '').trim();

  // If no browser key is provided, use the server-side Vercel env endpoint.
  if (!key) {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, model: m })
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!res.ok) {
      const msg = data?.error || text || `Server generate request failed (${res.status})`;
      throw new Error(msg);
    }
    const out = typeof data?.text === 'string' ? data.text : '';
    if (!out.trim()) throw new Error('Server returned no generated text.');
    return extractJson(out);
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(key)}`;

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.8,
      topP: 0.95,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json'
    }
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }

  if (!res.ok) {
    const msg = data?.error?.message || text || `Gemini request failed (${res.status})`;
    throw new Error(msg);
  }

  const parts = data?.candidates?.[0]?.content?.parts;
  const out = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
  if (!out.trim()) {
    const reason = data?.candidates?.[0]?.finishReason || 'no content';
    throw new Error(`Gemini returned no text (${reason}).`);
  }
  return extractJson(out);
}

export function extractJson(text) {
  const trimmed = String(text).trim();
  // direct parse first
  try { JSON.parse(trimmed); return trimmed; } catch { /* continue */ }

  // strip code fences
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const inner = fenced[1].trim();
    try { JSON.parse(inner); return inner; } catch { /* continue */ }
  }

  // find first { ... last }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    const slice = trimmed.slice(first, last + 1);
    try { JSON.parse(slice); return slice; } catch { /* continue */ }
  }
  throw new Error('Could not extract valid JSON from the model response.');
}
