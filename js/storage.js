const KEY = 'ah_settings_v1';
const USED_KEY = 'ah_used_v1';

const DEFAULTS = {
  trendsCacheUrl: './data/trends_cache.json',
  studioUrl: 'https://flipbook-studio-orpin.vercel.app/',
  studioOrigin: 'https://flipbook-studio-orpin.vercel.app',
  geminiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  mode: 'prompt'
};

function normalizeMode(mode) {
  return mode === 'gemini' ? 'gemini' : 'prompt';
}

const DEPRECATED_MODELS = new Set([
  'gemini-2.0-flash',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.5-flash'
]);

function normalizeModel(model) {
  const m = String(model || '').trim();
  if (!m || DEPRECATED_MODELS.has(m)) return DEFAULTS.geminiModel;
  return m;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULTS, ...parsed };
    merged.mode = normalizeMode(merged.mode);
    merged.geminiModel = normalizeModel(merged.geminiModel);
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  next.mode = normalizeMode(next.mode);
  next.geminiModel = normalizeModel(next.geminiModel);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function clearGeminiKey() {
  return saveSettings({ geminiKey: '' });
}

export function loadUsed() {
  try {
    const raw = localStorage.getItem(USED_KEY);
    if (!raw) return { trends: [], props: [] };
    const parsed = JSON.parse(raw);
    return {
      trends: Array.isArray(parsed.trends) ? parsed.trends : [],
      props: Array.isArray(parsed.props) ? parsed.props : []
    };
  } catch {
    return { trends: [], props: [] };
  }
}

export function saveUsed(used) {
  const safe = {
    trends: Array.isArray(used.trends) ? used.trends.slice(0, 200) : [],
    props: Array.isArray(used.props) ? used.props.slice(0, 200) : []
  };
  localStorage.setItem(USED_KEY, JSON.stringify(safe));
  return safe;
}

export function markTrendUsed(trendId) {
  if (!trendId) return loadUsed();
  const used = loadUsed();
  if (!used.trends.includes(trendId)) used.trends.unshift(trendId);
  return saveUsed(used);
}

export function markPropsUsed(props) {
  const used = loadUsed();
  for (const p of props || []) {
    const name = String(p).trim();
    if (name && !used.props.includes(name)) used.props.unshift(name);
  }
  return saveUsed(used);
}

export function resetUsed() {
  const empty = { trends: [], props: [] };
  localStorage.setItem(USED_KEY, JSON.stringify(empty));
  return empty;
}

const IDEAS_KEY = 'ah_idea_decisions_v1';

export function loadIdeaDecisions() {
  try {
    const raw = localStorage.getItem(IDEAS_KEY);
    if (!raw) return { items: {} };
    const parsed = JSON.parse(raw);
    const items = (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') ? parsed.items : {};
    return { items };
  } catch {
    return { items: {} };
  }
}

export function saveIdeaDecisions(data) {
  const safe = { items: (data && data.items && typeof data.items === 'object') ? data.items : {} };
  localStorage.setItem(IDEAS_KEY, JSON.stringify(safe));
  return safe;
}

export function setIdeaDecision(trendId, patch) {
  const id = String(trendId || '').trim();
  if (!id) return loadIdeaDecisions();
  const data = loadIdeaDecisions();
  const prev = (data.items[id] && typeof data.items[id] === 'object') ? data.items[id] : {};
  data.items[id] = {
    ...prev,
    ...patch,
    trendId: id,
    updatedAt: new Date().toISOString()
  };
  if (!data.items[id].createdAt) data.items[id].createdAt = data.items[id].updatedAt;
  return saveIdeaDecisions(data);
}

export function getIdeaDecision(trendId) {
  const id = String(trendId || '').trim();
  if (!id) return null;
  const data = loadIdeaDecisions();
  return data.items[id] || null;
}

export function listIdeaDecisions() {
  const data = loadIdeaDecisions();
  return Object.values(data.items || {}).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

const IDEAS_BOARD_KEY = 'ah_ideas_board_v1';
const SLATE_KEY = 'ah_weekly_slate_v1';
const CHANNEL_KEY = 'ah_channel_results_v1';

function safeParse(raw, fallback) { try { return JSON.parse(raw); } catch { return fallback; } }

export function loadIdeasBoard() {
  const data = safeParse(localStorage.getItem(IDEAS_BOARD_KEY) || '', { items: [] });
  const items = Array.isArray(data.items) ? data.items : [];
  return { items };
}
export function saveIdeasBoard(board) {
  const safe = { items: Array.isArray(board?.items) ? board.items.slice(0, 300) : [] };
  localStorage.setItem(IDEAS_BOARD_KEY, JSON.stringify(safe));
  return safe;
}
export function upsertIdeaBrief(entry) {
  const board = loadIdeasBoard();
  const id = String(entry?.id || '').trim() || ('idea-' + Date.now());
  const now = new Date().toISOString();
  const prev = board.items.find((x) => x && x.id === id) || {};
  const next = { ...prev, ...entry, id, updatedAt: now, createdAt: prev.createdAt || now };
  const rest = board.items.filter((x) => x && x.id !== id);
  board.items = [next, ...rest];
  saveIdeasBoard(board);
  return next;
}
export function removeIdeaBrief(id) {
  const board = loadIdeasBoard();
  board.items = board.items.filter((x) => x && x.id !== id);
  saveIdeasBoard(board);
  return board;
}
export function listIdeaBriefs() { return loadIdeasBoard().items; }

export function loadWeeklySlate() {
  const d = safeParse(localStorage.getItem(SLATE_KEY) || '', null);
  return {
    weekOf: d?.weekOf || new Date().toISOString().slice(0,10),
    timely: d?.timely || '',
    evergreen: d?.evergreen || '',
    experimental: d?.experimental || '',
    notes: d?.notes || ''
  };
}
export function saveWeeklySlate(patch) {
  const next = { ...loadWeeklySlate(), ...(patch || {}) };
  localStorage.setItem(SLATE_KEY, JSON.stringify(next));
  return next;
}

export function loadChannelResults() {
  const d = safeParse(localStorage.getItem(CHANNEL_KEY) || '', { items: [] });
  return { items: Array.isArray(d.items) ? d.items : [] };
}
export function saveChannelResults(data) {
  const safe = { items: Array.isArray(data?.items) ? data.items.slice(0, 300) : [] };
  localStorage.setItem(CHANNEL_KEY, JSON.stringify(safe));
  return safe;
}
export function addChannelResult(entry) {
  const data = loadChannelResults();
  const item = { id: 'res-' + Date.now(), createdAt: new Date().toISOString(), ...entry };
  data.items = [item, ...data.items.filter(Boolean)];
  saveChannelResults(data);
  return item;
}
export function removeChannelResult(id) {
  const data = loadChannelResults();
  data.items = data.items.filter((x) => x && x.id !== id);
  saveChannelResults(data);
  return data;
}
export function summarizeChannelLearnings(limit = 5) {
  const items = loadChannelResults().items.slice(0, limit);
  if (!items.length) return 'No channel results recorded yet.';
  return items.map((r) => {
    const bits = [r.title || r.ideaId || 'result'];
    if (r.format) bits.push(r.format);
    if (r.views) bits.push(r.views + ' views');
    if (r.retention) bits.push(r.retention + ' retention');
    if (r.outcome) bits.push('outcome: ' + r.outcome);
    if (r.note) bits.push('note: ' + r.note);
    return '- ' + bits.join(' | ');
  }).join('\n');
}
