import { safeParseJson } from './schema.js';

export async function loadTrendsCache(url) {
  const target = (url || './data/trends_cache.json').trim();
  const res = await fetch(target, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Cache fetch failed (${res.status} ${res.statusText})`);
  }
  const text = await res.text();
  const parsed = safeParseJson(text);
  if (!parsed.ok) throw new Error(`Cache is not valid JSON: ${parsed.error}`);
  return normalizeCache(parsed.value, target);
}

function cleanText(value) {
  let s = String(value ?? '');
  if (!s) return s;
  const reps = [
    ['â€™', "'"], ['â€˜', "'"], ['â€œ', '"'], ['â€', '"'], ['â€�', '"'],
    ['â€“', '-'], ['â€”', '-'], ['â€¦', '...'], ['Â ', ' '], ['Â', ''],
    ['Ã§','ç'],['Ã‡','Ç'],['Ä±','ı'],['Ä°','İ'],['ÄŸ','ğ'],['Äž','Ğ'],['ÅŸ','ş'],['Åž','Ş'],['Ã¶','ö'],['Ã–','Ö'],['Ã¼','ü'],['Ãœ','Ü'],
    ['Ã©','é'],['Ã¨','è'],['Ã ','à'],['Ã¡','á'],['Ã³','ó'],['Ãº','ú'],['Ã±','ñ']
  ];
  for (const [a,b] of reps) s = s.split(a).join(b);
  // common broken apostrophe pattern seen in feeds
  s = s.replace(/â?T/g, "'");
  s = s.replace(/�?T/g, "'");
  s = s.replace(/�/g, '');
  return s.trim();
}

function normalizeCache(data, sourceUrl) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Cache root must be a JSON object.');
  }
  const trends = Array.isArray(data.trends) ? data.trends : [];
  const clean = trends
    .filter((t) => t && typeof t === 'object')
    .map((t, i) => {
      const url = String(t.url || t.link || t.source_url || '').trim();
      const collectedAt = String(t.collectedAt || t.collected_at || t.published_at || t.publishedAt || '').trim();
      return {
        rank: Number.isInteger(t.rank) ? t.rank : i + 1,
        id: String(t.id || slug(t.title || `trend-${i + 1}`)),
        title: cleanText(t.title || 'Untitled trend'),
        source: cleanText(t.source || 'unknown'),
        region: cleanText(t.region || 'GLOBAL'),
        score: typeof t.score === 'number' ? t.score : 0,
        velocity: typeof t.velocity === 'number' ? t.velocity : 0,
        snippet: cleanText(t.snippet || ''),
        url,
        collectedAt
      };
    })
    .sort((a, b) => (b.score - a.score) || (a.rank - b.rank));

  return {
    updated_at: typeof data.updated_at === 'string' ? data.updated_at : null,
    trend_date: typeof data.trend_date === 'string' ? data.trend_date : null,
    window_hours: typeof data.window_hours === 'number' ? data.window_hours : null,
    sources_used: Array.isArray(data.sources_used) ? data.sources_used.map(String) : [],
    trends: clean,
    sourceUrl
  };
}

export function slug(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'trend';
}

export function formatAge(isoString) {
  if (!isoString) return 'unknown age';
  const t = Date.parse(isoString);
  if (Number.isNaN(t)) return 'unknown age';
  const diffMs = Date.now() - t;
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

export function formatDateTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
