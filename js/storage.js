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
