import { loadSettings, saveSettings, clearGeminiKey, loadUsed, markTrendUsed, markPropsUsed, resetUsed, setIdeaDecision, getIdeaDecision, listIdeaDecisions, upsertIdeaBrief, listIdeaBriefs, removeIdeaBrief, loadWeeklySlate, saveWeeklySlate, addChannelResult, removeChannelResult, loadChannelResults, summarizeChannelLearnings } from './storage.js';
import { loadTrendsCache, formatAge, formatDateTime, escapeHtml } from './trends.js';
import { buildDirectorPrompt, buildIdeaPlanPrompt, generateWithGemini, buildSceneId } from './director.js';
import { validateScenePacket, safeParseJson } from './schema.js';
import { initBridgeSender, openStudio, pingStudio, sendScenePacket, normalizeOrigin, getBridgeState } from './bridge-sender.js';

const state = {
  settings: loadSettings(),
  cache: null,
  trends: [],
  selectedTrendId: null,
  lastValidation: null,
  loadingCache: false,
  delivered: false
};

const els = {};

const IDEA_PLAN_KEY = 'animationhelper.ideaPlan.v1';
function defaultIdeaPlan() {
  return { audienceQuestion:'', premise:'', hook:'', payoff:'', format:'', visuals:'', creativeBrief:'', fitGrowing:false, fitAudience:false, fitStory:false, fitVisual:false, fitTrust:false };
}
function loadIdeaPlan() {
  try {
    const raw = localStorage.getItem(IDEA_PLAN_KEY);
    if (!raw) return defaultIdeaPlan();
    const p = JSON.parse(raw);
    return { ...defaultIdeaPlan(), ...(p && typeof p === 'object' ? p : {}) };
  } catch { return defaultIdeaPlan(); }
}
function saveIdeaPlan(plan) {
  const p = { ...defaultIdeaPlan(), ...(plan || {}) };
  try { localStorage.setItem(IDEA_PLAN_KEY, JSON.stringify(p)); } catch {}
  return p;
}
function readIdeaPlanFromUi() {
  return {
    audienceQuestion: (els.ideaAudience?.value || '').trim(),
    premise: (els.ideaPremise?.value || '').trim(),
    hook: (els.ideaHook?.value || '').trim(),
    payoff: (els.ideaPayoff?.value || '').trim(),
    format: (els.ideaFormat?.value || '').trim(),
    visuals: (els.ideaVisuals?.value || '').trim(),
    creativeBrief: (els.creativeBrief?.value || '').trim(),
    fitGrowing: !!els.fitGrowing?.checked,
    fitAudience: !!els.fitAudience?.checked,
    fitStory: !!els.fitStory?.checked,
    fitVisual: !!els.fitVisual?.checked,
    fitTrust: !!els.fitTrust?.checked
  };
}
function restoreIdeaPlanToUi() {
  const p = state.ideaPlan || defaultIdeaPlan();
  if (els.ideaAudience) els.ideaAudience.value = p.audienceQuestion || '';
  if (els.ideaPremise) els.ideaPremise.value = p.premise || '';
  if (els.ideaHook) els.ideaHook.value = p.hook || '';
  if (els.ideaPayoff) els.ideaPayoff.value = p.payoff || '';
  if (els.ideaFormat) els.ideaFormat.value = p.format || '';
  if (els.ideaVisuals) els.ideaVisuals.value = p.visuals || '';
  if (els.creativeBrief && !els.creativeBrief.value) els.creativeBrief.value = p.creativeBrief || '';
  if (els.fitGrowing) els.fitGrowing.checked = !!p.fitGrowing;
  if (els.fitAudience) els.fitAudience.checked = !!p.fitAudience;
  if (els.fitStory) els.fitStory.checked = !!p.fitStory;
  if (els.fitVisual) els.fitVisual.checked = !!p.fitVisual;
  if (els.fitTrust) els.fitTrust.checked = !!p.fitTrust;
  renderFitNote();
}
function persistIdeaPlan() {
  state.ideaPlan = saveIdeaPlan(readIdeaPlanFromUi());
  renderFitNote();
}
function fitSummaryFromPlan(p) {
  const checks = [
    ['growing/timely', !!p.fitGrowing],
    ['audience fit', !!p.fitAudience],
    ['clear story', !!p.fitStory],
    ['visual potential', !!p.fitVisual],
    ['trustworthy evidence', !!p.fitTrust]
  ];
  const yes = checks.filter(([,v]) => v).map(([k]) => k);
  const no = checks.filter(([,v]) => !v).map(([k]) => k);
  if (!yes.length && !no.length) return '(not specified)';
  return 'Pass: ' + (yes.length ? yes.join(', ') : 'none') + '. Missing: ' + (no.length ? no.join(', ') : 'none') + '.';
}
function renderFitNote() {
  if (!els.fitNote) return;
  const p = readIdeaPlanFromUi();
  const score = [p.fitGrowing,p.fitAudience,p.fitStory,p.fitVisual,p.fitTrust].filter(Boolean).length;
  els.fitNote.textContent = score >= 4
    ? 'Strong candidate (' + score + '/5 checks). Turn it into a clear stickman story.'
    : score >= 2
      ? 'Promising but incomplete (' + score + '/5 checks). Tighten the weak parts before generating.'
      : 'Weak/unclear (' + score + '/5 checks). Pick a trend with clearer evidence or visual story.';
}

const PAGE_META = {
  trends: {
    kicker: 'Part A - Signal',
    title: 'Trend Radar',
    sub: 'Fresh multi-source signals ranked by momentum. Pick a trend to turn into a scene.'
  },
  director: {
    kicker: 'Part B - Direction',
    title: 'Director Coach',
    sub: 'Turn the selected trend into a structured, studio-ready scene packet.'
  },
  bridge: {
    kicker: 'Part C - Delivery',
    title: 'Studio Bridge',
    sub: 'Send validated packets to Flipbook Studio and watch for the ACK.'
  },
  settings: {
    kicker: 'Config',
    title: 'Settings',
    sub: 'Local workspace and connection preferences. Saved in this browser only.'
  }
};

const REFRESH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 7v5h-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4 17v-5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M20 12a8 8 0 0 0-13.66-5.66L4 9m0 3a8 8 0 0 0 13.66 5.66L20 15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

document.addEventListener('DOMContentLoaded', init);

function init() {
  bindEls();
  state.ideaPlan = loadIdeaPlan();
  bindNav();
  bindEvents();
  applySettingsToUi();
  restoreIdeaPlanToUi();
  initBridgeSender({ onLog: addLog, onAck: handleAck, onReady: handleStudioReady, onTimeout: handleStudioTimeout });
  updateBridgeTarget();
  updateModeUi();
  refreshUsedHint();
  const initial = (location.hash || '#trends').replace('#', '');
  showPage(['trends', 'director', 'bridge', 'ideas', 'settings'].includes(initial) ? initial : 'trends');
  loadCache().catch((err) => {
    setCacheStatus('err', 'Cache load failed');
    addLog(`Cache load failed: ${err.message}`, 'err');
    renderTrends();
  });
  renderPacketSummary(null);
  renderTrendEvidence();
  renderIdeaDecision();
  renderIdeasBoard();
  renderSlate();
  renderResults();
  setValidationState('idle', 'Validation: waiting for a scene packet.');
}

function bindEls() {
  const ids = [
    'pageKicker','pageTitle','pageSub',
    'navTrendCount','navMode','navBridge','navKey','navIdeas',
    'pipeCollect','pipeDirect','pipeSend',
    'cacheStatusPill','cacheStatusDot','cacheStatusText','btnRefreshCache',
    'statUpdated','statUpdatedAge','statTrendCount','statSourcesList','statTrend','statTrendMeta','statPacket','statPacketMeta',
    'trendSearch','trendSort','trendResultCount','trendList','cacheMeta','cacheWindow',
    'trendContext','trendContextHint','creativeBrief','btnAutofillPlan','btnBuildPrompt','btnGenerate','btnCopyPrompt','btnValidate','btnResetUsed',
  'trendEvidence','evidenceStatus','ideaAudience','ideaPremise','ideaHook','ideaPayoff','ideaFormat','ideaVisuals','fitGrowing','fitAudience','fitStory','fitVisual','fitTrust','fitNote',
  'ideaDecisionMeta','ideaDecisionStatus','ideaDecisionReason','btnSaveIdeaDecision',
    'promptOutput','jsonOutput','promptMeta','jsonMeta','btnLoadSample','validationBar','validationIcon','validationText',
    'bridgeTargetLabel','btnPingStudio','btnSendStudio','btnOpenStudio','btnDownloadJson','btnCopyJson','ackPill','ackDot','ackText','deliveryLog','btnClearLog',
    'sumSceneId','sumTrend','sumFrames','sumBeats','sumPayload','sumValidation',
    'settingCacheUrl','settingStudioUrl','settingStudioOrigin','settingGeminiKey','settingGeminiModel','geminiKeyStatus','btnToggleKey','btnSaveSettings','btnClearKey','settingsSaved'
  ];
  for (const id of ids) els[id] = document.getElementById(id);
}

function bindNav() {
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-nav');
      showPage(name);
    });
  });
}

function showPage(name) {
  const page = PAGE_META[name] ? name : 'trends';
  document.querySelectorAll('[data-nav]').forEach((b) => {
    const active = b.getAttribute('data-nav') === page;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-page]').forEach((p) => p.classList.toggle('active', p.getAttribute('data-page') === page));
  const meta = PAGE_META[page];
  if (els.pageKicker) els.pageKicker.textContent = meta.kicker;
  if (els.pageTitle) els.pageTitle.textContent = meta.title;
  if (els.pageSub) els.pageSub.textContent = meta.sub;
  document.title = meta.title + ' - Animationhelper';
  // keep URL hash in sync for refresh/deep-link
  try { history.replaceState(null, '', `#${page}`); } catch (_) {}
  updatePipelineProgress();
}

function bindEvents() {
  els.btnRefreshCache.addEventListener('click', () => {
    loadCache().catch((err) => {
      setCacheStatus('err', 'Cache load failed');
      addLog(`Cache load failed: ${err.message}`, 'err');
    });
  });
  els.trendSearch.addEventListener('input', renderTrends);
  if (els.trendSort) els.trendSort.addEventListener('change', renderTrends);

  document.querySelectorAll('input[name="genMode"]').forEach((r) => {
    r.addEventListener('change', () => {
      state.settings.mode = r.value;
      saveSettings({ mode: r.value });
      updateModeUi();
    });
  });

  if (els.btnAutofillPlan) els.btnAutofillPlan.addEventListener('click', onAutofillPlan);
  els.btnBuildPrompt.addEventListener('click', onBuildPrompt);
  els.btnGenerate.addEventListener('click', onGenerate);
  els.btnCopyPrompt.addEventListener('click', async () => {
    const ok = await copyText(els.promptOutput.value, 'Prompt copied.');
    if (ok) flashButton(els.btnCopyPrompt, 'Copied!');
  });
  els.btnValidate.addEventListener('click', onValidate);
  els.btnLoadSample.addEventListener('click', loadSamplePacket);
  els.btnResetUsed.addEventListener('click', () => {
    resetUsed();
    refreshUsedHint();
    addLog('Anti-repetition memory cleared (used trends/props).', 'warn');
  });

  els.trendContext.addEventListener('input', () => {
    els.trendContext.dataset.autofill = '0';
  });
  els.promptOutput.addEventListener('input', updatePromptMeta);
  els.jsonOutput.addEventListener('input', () => {
    state.delivered = false;
    updateJsonMeta(null);
    renderPacketSummary(tryParsePacket(els.jsonOutput.value));
    updatePipelineProgress();
  });

  els.btnPingStudio.addEventListener('click', onPingStudio);
  els.btnOpenStudio.addEventListener('click', onOpenStudio);
  els.btnSendStudio.addEventListener('click', onSendStudio);
  els.btnDownloadJson.addEventListener('click', onDownloadJson);
  els.btnCopyJson.addEventListener('click', async () => {
    const ok = await copyText(els.jsonOutput.value, 'Scene packet JSON copied.');
    if (ok) flashButton(els.btnCopyJson, 'Copied!');
  });
  els.btnClearLog.addEventListener('click', () => { els.deliveryLog.innerHTML = '<div class="log-empty">Bridge events will appear here.</div>'; });

  els.btnSaveSettings.addEventListener('click', onSaveSettings);
  els.btnClearKey.addEventListener('click', () => {
    state.settings = clearGeminiKey();
    els.settingGeminiKey.value = '';
    updateKeyStatus();
    addLog('Gemini API key cleared from localStorage.', 'warn');
    flashSettingsSaved('Key cleared');
  });
  els.btnToggleKey.addEventListener('click', () => {
    const isPass = els.settingGeminiKey.type === 'password';
    els.settingGeminiKey.type = isPass ? 'text' : 'password';
    els.btnToggleKey.textContent = isPass ? 'Hide' : 'Show';
  });

  // Power-user shortcuts: Ctrl/Cmd + Enter
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
    const activeId = document.activeElement?.id;
    if (activeId === 'jsonOutput') { e.preventDefault(); onValidate(); }
    else if (activeId === 'trendContext' || activeId === 'creativeBrief') { e.preventDefault(); onBuildPrompt(); }
  });
}

function applySettingsToUi() {
  els.settingCacheUrl.value = state.settings.trendsCacheUrl || './data/trends_cache.json';
  els.settingStudioUrl.value = state.settings.studioUrl || '';
  els.settingStudioOrigin.value = state.settings.studioOrigin || '';
  els.settingGeminiKey.value = state.settings.geminiKey || '';
  els.settingGeminiModel.value = state.settings.geminiModel || 'gemini-3.5-flash-lite';
  const mode = state.settings.mode === 'gemini' ? 'gemini' : 'prompt';
  document.getElementById(mode === 'gemini' ? 'modeGemini' : 'modePrompt').checked = true;
  updateKeyStatus();
  updateBridgeTarget();
}

function updateModeUi() {
  const mode = state.settings.mode === 'gemini' ? 'gemini' : 'prompt';
  els.navMode.textContent = mode === 'gemini' ? 'gemini' : 'no-key';
  els.btnGenerate.disabled = false;
  els.btnGenerate.title = mode === 'gemini'
    ? 'Generate scene packet using Gemini (browser key or Vercel env)'
    : 'Generate with Gemini (will switch to Gemini mode). Or use Copy prompt for manual mode.';
}

function updateKeyStatus() {
  const has = !!(state.settings.geminiKey && state.settings.geminiKey.trim());
  els.geminiKeyStatus.textContent = has ? 'set (local only)' : 'not set';
  els.navKey.textContent = has ? 'key set' : 'key off';
}

function updateBridgeTarget() {
  const url = state.settings.studioUrl || '';
  const origin = state.settings.studioOrigin || (url ? safeOrigin(url) : '');
  els.bridgeTargetLabel.textContent = origin || url || 'not set';
}

function safeOrigin(url) {
  try { return normalizeOrigin(url); } catch { return ''; }
}

async function loadCache() {
  if (state.loadingCache) return;
  state.loadingCache = true;
  els.btnRefreshCache.disabled = true;
  els.btnRefreshCache.textContent = 'Loading...';
  const url = (els.settingCacheUrl?.value || state.settings.trendsCacheUrl || './data/trends_cache.json').trim();
  setCacheStatus('loading', 'Loading cache...');
  try {
    const cache = await loadTrendsCache(url);
    state.cache = cache;
    state.trends = cache.trends;
    if (!state.selectedTrendId && state.trends.length) state.selectedTrendId = state.trends[0].id;
    // if selected no longer exists, keep selection if manual, else pick first
    if (state.selectedTrendId && !state.trends.find((t) => t.id === state.selectedTrendId) && state.trends.length) {
      state.selectedTrendId = state.trends[0].id;
    }
    renderTrends();
    renderCacheMeta();
    fillTrendContext();
    setCacheStatus('ok', `Loaded ${cache.trends.length} trends`);
    addLog(`Loaded trend cache (${cache.trends.length} trends) from ${cache.sourceUrl}.`, 'ok');
    updatePipelineProgress();
  } finally {
    state.loadingCache = false;
    els.btnRefreshCache.disabled = false;
    els.btnRefreshCache.innerHTML = `${REFRESH_ICON} Refresh cache`;
  }
}

function setCacheStatus(kind, text) {
  els.cacheStatusText.textContent = text;
  els.cacheStatusDot.className = 'status-dot' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : kind === 'loading' ? ' loading' : '');
}

function renderCacheMeta() {
  const c = state.cache;
  if (!c) return;
  els.cacheMeta.textContent = `Cache: ${c.sourceUrl}`;
  els.cacheWindow.textContent = 'Window: ' + (c.window_hours ?? '-') + 'h' + (c.trend_date ? ' / date: ' + c.trend_date : '');
  els.statUpdated.textContent = c.updated_at ? formatDateTime(c.updated_at) : '-';
  const age = formatAge(c.updated_at);
  els.statUpdatedAge.textContent = c.updated_at ? `Updated ${age}` : 'No updated_at in cache';
  // stale warning
  if (c.updated_at) {
    const ageMs = Date.now() - Date.parse(c.updated_at);
    if (ageMs > 6 * 60 * 60 * 1000) {
      els.statUpdatedAge.textContent = `Updated ${age} (stale)`;
      setCacheStatus('ok', `Loaded ${c.trends.length} trends (stale)`);
      els.cacheStatusDot.className = 'status-dot warn';
    }
  }
  els.statTrendCount.textContent = String(c.trends.length);
  const srcCount = c.sources_used.length;
  els.statSourcesList.textContent = srcCount ? `${srcCount} sources: ${c.sources_used.join(', ')}` : 'No source metadata';
  els.navTrendCount.textContent = String(c.trends.length);
}

function renderTrends() {
  const q = (els.trendSearch.value || '').trim().toLowerCase();
  const sortMode = els.trendSort?.value || 'score';
  const filtered = state.trends.filter((t) => {
    if (!q) return true;
    return `${t.title} ${t.snippet} ${t.source} ${t.region}`.toLowerCase().includes(q);
  });
  const items = [...filtered].sort((a, b) => {
    if (sortMode === 'rank') return a.rank - b.rank;
    if (sortMode === 'velocity') return (b.velocity - a.velocity) || (b.score - a.score) || (a.rank - b.rank);
    return (b.score - a.score) || (a.rank - b.rank);
  });

  if (els.trendResultCount) {
    const total = state.trends.length;
    els.trendResultCount.textContent = (q || sortMode !== 'score')
      ? `${items.length} of ${total} trends`
      : `${total} trends`;
  }

  if (!items.length) {
    els.trendList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">[]</div>
        <div class="empty-title">${state.trends.length ? 'No matching trends' : 'No trends loaded'}</div>
        <div class="empty-text">${state.trends.length ? 'Try a different filter.' : 'Load <code>data/trends_cache.json</code> or set a cache URL in Settings.'}</div>
      </div>`;
    renderSelectedTrend();
    updatePipelineProgress();
    return;
  }

  els.trendList.innerHTML = items.map((t) => {
    const isSelected = t.id === state.selectedTrendId;
    const selected = isSelected ? ' selected' : '';
    const vel = typeof t.velocity === 'number' ? t.velocity : 0;
    const velClass = vel > 0 ? '' : vel < 0 ? ' neg' : ' flat';
    const velText = vel > 0 ? `+${vel}` : `${vel}`;
    const rankClass = t.rank <= 3 ? ' rank-top' : '';
    const snippet = (t.snippet || '').trim();
    const showSnippet = snippet && snippet !== 'No snippet';
    const pct = Math.max(0, Math.min(100, Number(t.score) || 0));
    const decision = getIdeaDecision(t.id);
    const decisionTag = decision && decision.status ? '<span class="tag tag-decision tag-' + escapeHtml(String(decision.status)) + '">' + escapeHtml(String(decision.status)) + '</span>' : '';
    return `
      <button type="button" class="trend-item${selected}" data-trend-id="${escapeHtml(t.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
        <div class="trend-rank${rankClass}">#${escapeHtml(String(t.rank))}</div>
        <div class="trend-main">
          <div class="trend-title">${escapeHtml(t.title)}</div>
          ${showSnippet ? `<div class="trend-snippet">${escapeHtml(snippet)}</div>` : ''}
          <div class="trend-tags">
            <span class="tag tag-region">${escapeHtml(t.region)}</span>
            <span class="tag">${escapeHtml(t.source)}</span>
            ${decisionTag}
          </div>
        </div>
        <div class="trend-score">
          <span class="score-num">${escapeHtml(String(t.score))}</span>
          <span class="score-vel${velClass}">${escapeHtml(velText)} vel</span>
          <span class="score-bar" aria-hidden="true"><span class="score-bar-fill" style="width:${pct}%"></span></span>
        </div>
      </button>`;
  }).join('');

  els.trendList.querySelectorAll('[data-trend-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedTrendId = btn.getAttribute('data-trend-id');
      renderTrends();
      fillTrendContext();
    });
  });

  renderSelectedTrend();
  updatePipelineProgress();
}

function getSelectedTrend() {
  return state.trends.find((t) => t.id === state.selectedTrendId) || null;
}

function renderSelectedTrend() {
  const t = getSelectedTrend();
  if (!t) {
    els.statTrend.textContent = 'None';
    els.statTrend.removeAttribute('title');
    els.statTrendMeta.textContent = state.trends.length ? 'Pick a trend to direct' : 'Load cache to see trends';
    return;
  }
  els.statTrend.textContent = t.title;
  els.statTrend.title = t.title;
  els.statTrendMeta.textContent = t.region + ' / ' + t.source + ' / score ' + t.score;
}

function onSaveIdeaBrief() {
  const t = getSelectedTrend();
  const plan = readIdeaPlanFromUi();
  const id = (t?.id ? 'idea-' + t.id : 'idea-manual-' + Date.now());
  const entry = {
    id,
    trendId: t?.id || '',
    title: t?.title || plan.premise || 'Manual idea',
    source: t?.source || '',
    url: t?.url || '',
    score: t?.score ?? null,
    velocity: t?.velocity ?? null,
    snippet: t?.snippet || '',
    plan,
    fitSummary: fitSummaryFromPlan(plan),
    decision: t ? (getIdeaDecision(t.id) || null) : null
  };
  upsertIdeaBrief(entry);
  renderIdeasBoard();
  addLog('Idea brief saved: ' + entry.title, 'ok');
}

function renderIdeasBoard() {
  const items = listIdeaBriefs();
  if (els.navIdeas) els.navIdeas.textContent = String(items.length);
  if (els.ideasCount) els.ideasCount.textContent = items.length + ' saved';
  if (!els.ideasList) return;
  if (!items.length) {
    els.ideasList.innerHTML = '<div class="evidence-empty">No saved idea briefs yet. Build a plan in Director and click “Save current brief”.</div>';
    return;
  }
  els.ideasList.innerHTML = items.slice(0, 30).map((it) => {
    const meta = [it.source, it.plan?.format, it.decision?.status].filter(Boolean).join(' / ');
    return '<div class="idea-item">' +
      '<div class="idea-item-main">' +
        '<div class="idea-item-title">' + escapeHtml(it.title || 'Untitled') + '</div>' +
        '<div class="idea-item-meta">' + escapeHtml(meta || 'saved brief') + '</div>' +
        (it.plan?.premise ? '<div class="idea-item-meta">' + escapeHtml(it.plan.premise) + '</div>' : '') +
      '</div>' +
      '<div class="idea-item-actions">' +
        '<button class="btn btn-ghost btn-small" data-idea-load="' + escapeHtml(it.id) + '" type="button">Load</button>' +
        '<button class="btn btn-ghost btn-small" data-idea-del="' + escapeHtml(it.id) + '" type="button">Delete</button>' +
      '</div>' +
    '</div>';
  }).join('');
  els.ideasList.querySelectorAll('[data-idea-load]').forEach((btn) => btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-idea-load');
    const it = listIdeaBriefs().find((x) => x.id === id);
    if (!it) return;
    state.ideaPlan = { ...defaultIdeaPlan(), ...(it.plan || {}) };
    saveIdeaPlan(state.ideaPlan);
    restoreIdeaPlanToUi();
    if (it.trendId) {
      state.selectedTrendId = it.trendId;
      renderTrends();
      fillTrendContext();
    }
    addLog('Loaded idea brief: ' + (it.title || id), 'ok');
    showPage('director');
  }));
  els.ideasList.querySelectorAll('[data-idea-del]').forEach((btn) => btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-idea-del');
    removeIdeaBrief(id);
    renderIdeasBoard();
    addLog('Deleted idea brief.', 'warn');
  }));
}

function onSaveSlate() {
  saveWeeklySlate({
    weekOf: els.slateWeekOf?.value || '',
    timely: (els.slateTimely?.value || '').trim(),
    evergreen: (els.slateEvergreen?.value || '').trim(),
    experimental: (els.slateExperimental?.value || '').trim(),
    notes: (els.slateNotes?.value || '').trim()
  });
  renderSlate();
  addLog('Weekly slate saved.', 'ok');
}
function renderSlate() {
  const s = loadWeeklySlate();
  if (els.slateWeekOf) els.slateWeekOf.value = s.weekOf || '';
  if (els.slateTimely) els.slateTimely.value = s.timely || '';
  if (els.slateEvergreen) els.slateEvergreen.value = s.evergreen || '';
  if (els.slateExperimental) els.slateExperimental.value = s.experimental || '';
  if (els.slateNotes) els.slateNotes.value = s.notes || '';
  if (els.slateMeta) els.slateMeta.textContent = s.weekOf ? ('week of ' + s.weekOf) : 'this week';
}

function onAddResult() {
  const title = (els.resultTitle?.value || '').trim();
  if (!title) { addLog('Add a video/idea title for the result.', 'warn'); return; }
  addChannelResult({
    title,
    format: (els.resultFormat?.value || '').trim(),
    views: (els.resultViews?.value || '').trim(),
    retention: (els.resultRetention?.value || '').trim(),
    outcome: (els.resultOutcome?.value || 'average').trim(),
    note: (els.resultNote?.value || '').trim()
  });
  if (els.resultTitle) els.resultTitle.value = '';
  if (els.resultFormat) els.resultFormat.value = '';
  if (els.resultViews) els.resultViews.value = '';
  if (els.resultRetention) els.resultRetention.value = '';
  if (els.resultNote) els.resultNote.value = '';
  renderResults();
  addLog('Channel result saved.', 'ok');
}
function renderResults() {
  const items = loadChannelResults().items;
  if (els.resultsCount) els.resultsCount.textContent = items.length + ' results';
  if (!els.resultsList) return;
  if (!items.length) {
    els.resultsList.innerHTML = '<div class="evidence-empty">No channel results yet. Add real outcomes to improve future idea choices.</div>';
    return;
  }
  els.resultsList.innerHTML = items.slice(0, 20).map((r) => {
    const meta = [r.format, r.views ? r.views + ' views' : '', r.retention ? r.retention + ' retention' : '', r.outcome].filter(Boolean).join(' / ');
    return '<div class="idea-item">' +
      '<div class="idea-item-main">' +
        '<div class="idea-item-title">' + escapeHtml(r.title || 'Result') + '</div>' +
        '<div class="idea-item-meta">' + escapeHtml(meta) + '</div>' +
        (r.note ? '<div class="idea-item-meta">' + escapeHtml(r.note) + '</div>' : '') +
      '</div>' +
      '<div class="idea-item-actions"><button class="btn btn-ghost btn-small" data-result-del="' + escapeHtml(r.id) + '" type="button">Delete</button></div>' +
    '</div>';
  }).join('');
  els.resultsList.querySelectorAll('[data-result-del]').forEach((btn) => btn.addEventListener('click', () => {
    removeChannelResult(btn.getAttribute('data-result-del'));
    renderResults();
  }));
}

function onSaveIdeaDecision() {
  const t = getSelectedTrend();
  if (!t) { addLog('Select a trend before saving an idea decision.', 'warn'); return; }
  const status = (els.ideaDecisionStatus?.value || 'saved').trim();
  const reason = (els.ideaDecisionReason?.value || '').trim();
  const plan = readIdeaPlanFromUi();
  setIdeaDecision(t.id, {
    status, reason,
    trendTitle: t.title || '',
    trendSource: t.source || '',
    trendUrl: t.url || '',
    trendScore: t.score ?? null,
    trendVelocity: t.velocity ?? null,
    plan
  });
  renderIdeaDecision();
  renderTrends();
  addLog('Idea decision saved: ' + status + ' - ' + (t.title || t.id) + '.', 'ok');
}

function renderIdeaDecision() {
  const t = getSelectedTrend();
  const d = t ? getIdeaDecision(t.id) : null;
  if (els.ideaDecisionStatus) els.ideaDecisionStatus.value = d?.status || 'saved';
  if (els.ideaDecisionReason) els.ideaDecisionReason.value = d?.reason || '';
  if (els.ideaDecisionMeta) {
    if (!t) els.ideaDecisionMeta.textContent = 'select a trend';
    else if (!d) els.ideaDecisionMeta.textContent = 'not saved';
    else els.ideaDecisionMeta.textContent = d.status + (d.updatedAt ? ' · ' + formatAge(d.updatedAt) : '');
  }
}

function trendFallbackUrl(t) {
  const title = String(t?.title || '').trim();
  const region = String(t?.region || 'US').trim().toUpperCase();
  const src = String(t?.source || '');
  const m = src.match(/google_trends_([a-z]{2})/i);
  const geo = (m ? m[1] : (region.length === 2 ? region : 'US')).toUpperCase();
  if (src.startsWith('google_trends_')) {
    return 'https://trends.google.com/trends/explore?geo=' + encodeURIComponent(geo) + '&q=' + encodeURIComponent(title);
  }
  if (title) return 'https://www.google.com/search?q=' + encodeURIComponent(title + ' ' + (region !== 'GLOBAL' ? region : ''));
  return '';
}

function renderTrendEvidence() {
  const t = getSelectedTrend();
  if (!els.trendEvidence) return;
  if (!t) {
    els.trendEvidence.innerHTML = '<div class="evidence-empty">Select a trend in Trend Radar to see source, date, score, and why it may be worth making.</div>';
    if (els.evidenceStatus) els.evidenceStatus.textContent = 'no trend selected';
    return;
  }
  const collectedRaw = t.collectedAt || t.collected_at || t.published_at || t.publishedAt || state.trendCache?.updated_at || t.age || '';
  const age = collectedRaw ? (formatAge(collectedRaw) || 'unknown') : 'unknown';
  const when = collectedRaw ? (formatDateTime(collectedRaw) || String(collectedRaw)) : 'unknown';
  const src = escapeHtml(t.source || 'unknown');
  const url = (t.url || t.link || t.source_url || '').toString();
  const directUrl = /^https?:\/\//i.test(url) ? url : '';
  const fallbackUrl = directUrl ? '' : trendFallbackUrl(t);
  const conf = t.confidence || (t.sources && t.sources.length > 1 ? 'medium (multi-source)' : 'low (single source)');
  const sources = Array.isArray(t.sources) && t.sources.length ? t.sources : (t.source ? [t.source] : []);
  const why = [
    t.velocity != null ? 'Velocity ' + escapeHtml(String(t.velocity)) : null,
    t.score != null ? 'Score ' + escapeHtml(String(t.score)) : null,
    t.region ? 'Region ' + escapeHtml(String(t.region)) : null
  ].filter(Boolean).join(' / ');
  const linkHtml = directUrl
    ? '<a class="evidence-link" href="' + escapeHtml(directUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(directUrl) + '</a>'
    : (fallbackUrl
      ? '<a class="evidence-link" href="' + escapeHtml(fallbackUrl) + '" target="_blank" rel="noopener noreferrer">Open source search</a><span class="evidence-note"> (no direct link in cache)</span>'
      : escapeHtml('not provided'));
  const collectedLabel = t.collectedAt || t.collected_at || t.published_at || t.publishedAt ? when : (state.trendCache?.updated_at ? when + ' (cache updated)' : when);
  els.trendEvidence.innerHTML = ''
    + '<div class="evidence-title">' + escapeHtml(t.title || 'Untitled trend') + '</div>'
    + '<div class="evidence-meta">'
    + '<span class="evidence-pill">' + src + '</span>'
    + '<span class="evidence-pill">' + escapeHtml(String(t.region || 'GLOBAL')) + '</span>'
    + '<span class="evidence-pill">score ' + escapeHtml(String(t.score ?? '-')) + '</span>'
    + '<span class="evidence-pill">vel ' + escapeHtml(String(t.velocity ?? '-')) + '</span>'
    + '</div>'
    + '<div class="evidence-row"><span class="evidence-k">Collected</span><span class="evidence-v">' + escapeHtml(collectedLabel) + ' (' + escapeHtml(age) + ')</span></div>'
    + '<div class="evidence-row"><span class="evidence-k">Source link</span><span class="evidence-v">' + linkHtml + '</span></div>'
    + '<div class="evidence-row"><span class="evidence-k">Why it may matter</span><span class="evidence-v">' + escapeHtml(t.snippet || 'No snippet provided. Open the source and confirm the real audience question.') + '</span></div>'
    + '<div class="evidence-row"><span class="evidence-k">Evidence</span><span class="evidence-v">' + escapeHtml(sources.join(', ') || 'unknown') + ' / confidence: ' + escapeHtml(String(conf)) + (why ? ' / ' + why : '') + '</span></div>'
    + '<div class="evidence-row"><span class="evidence-k">Decision note</span><span class="evidence-v">Use this as a signal, not proof. Confirm with the source before making factual claims.</span></div>';
  if (els.evidenceStatus) els.evidenceStatus.textContent = 'from ' + (t.source || 'cache');
  renderIdeaDecision();
}

function fillTrendContext() {
  const t = getSelectedTrend();
  renderTrendEvidence();
  if (!t) return;
  const collectedRaw = t.collectedAt || t.collected_at || t.published_at || t.publishedAt || state.trendCache?.updated_at || '';
  const url = t.url || t.link || t.source_url || trendFallbackUrl(t) || '';
  const lines = [
    'Trend: ' + t.title,
    'ID: ' + t.id,
    'Region: ' + t.region,
    'Source: ' + t.source,
    'Score: ' + t.score,
    'Velocity: ' + t.velocity,
    'Snippet: ' + (t.snippet || ''),
    url ? 'URL: ' + url : null,
    collectedRaw ? 'Collected: ' + collectedRaw : null
  ].filter(Boolean);
  // Only auto-fill if empty or previously auto-filled.
  const current = els.trendContext.value.trim();
  const wasAuto = els.trendContext.dataset.autofill === '1';
  if (!current || wasAuto) {
    els.trendContext.value = lines.join('\n');
    els.trendContext.dataset.autofill = '1';
  }
  els.trendContextHint.textContent = 'selected from cache';
}

async function onAutofillPlan() {
  const t = getSelectedTrend();
  if (!t && !(els.trendContext?.value || '').trim()) {
    addLog('Select a trend or enter context before auto-filling a plan.', 'warn');
    setValidationState('warn', 'Select a trend first so AI can fill the idea gaps.');
    return;
  }
  if (els.btnAutofillPlan) { els.btnAutofillPlan.disabled = true; els.btnAutofillPlan.textContent = 'Filling plan...'; }
  try {
    const learnings = summarizeChannelLearnings(5);
    const trendUrl = t?.url || t?.link || t?.source_url || (t ? trendFallbackUrl(t) : '');
    const collectedAt = t?.collectedAt || t?.collected_at || t?.published_at || t?.publishedAt || state.trendCache?.updated_at || t?.age || '';
    const evidence = {
      sourceUrl: trendUrl,
      collectedAt,
      sources: t ? [t.source, trendUrl].filter(Boolean) : [],
      confidence: t ? (t.confidence || ((t.sources && t.sources.length > 1) ? 'medium (multi-source)' : 'low (single source)')) : '',
      notes: (t?.snippet || '') + (els.trendContext?.value ? ('\nContext:\n' + els.trendContext.value) : '')
    };
    const prompt = buildIdeaPlanPrompt({ trend: t, evidence, channelLearnings: learnings });
    const model = (els.settingGeminiModel?.value?.trim() || state.settings.geminiModel || 'gemini-3.5-flash-lite').trim();
    const apiKey = (els.settingGeminiKey?.value || state.settings.geminiKey || '').trim();
    addLog('Auto-filling idea plan with AI...', 'warn');
    const jsonText = await generateWithGemini({ apiKey, model, prompt });
    const parsed = safeParseJson(jsonText);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') throw new Error('AI returned invalid plan JSON.');
    const plan = parsed.value;
    if (els.ideaAudience) els.ideaAudience.value = String(plan.audience_question || plan.audienceQuestion || '').trim();
    if (els.ideaPremise) els.ideaPremise.value = String(plan.premise || '').trim();
    if (els.ideaHook) els.ideaHook.value = String(plan.hook || '').trim();
    if (els.ideaPayoff) els.ideaPayoff.value = String(plan.payoff || '').trim();
    if (els.ideaFormat) els.ideaFormat.value = String(plan.format || '').trim();
    if (els.ideaVisuals) els.ideaVisuals.value = String(plan.visuals || plan.visual_moments || '').trim();
    const extra = [plan.extra_direction || plan.extraDirection || '', plan.why_now ? ('Why now: ' + plan.why_now) : '', plan.risk_note ? ('Risk: ' + plan.risk_note) : ''].filter(Boolean).join('\n');
    if (els.creativeBrief && extra) els.creativeBrief.value = extra;
    const fit = plan.fit || {};
    if (els.fitGrowing) els.fitGrowing.checked = !!fit.growing;
    if (els.fitAudience) els.fitAudience.checked = !!fit.audience;
    if (els.fitStory) els.fitStory.checked = !!fit.story;
    if (els.fitVisual) els.fitVisual.checked = !!fit.visual;
    if (els.fitTrust) els.fitTrust.checked = !!fit.trust;
    persistIdeaPlan();
    renderFitNote();
    setValidationState('ok', 'Idea plan auto-filled. Review/edit it, then build prompt / generate scene packet.');
    addLog('Idea plan auto-filled by AI. Review before generating.', 'ok');
  } catch (err) {
    addLog('Auto-fill plan failed: ' + (err.message || String(err)), 'err');
    setValidationState('err', 'Auto-fill plan failed: ' + (err.message || String(err)));
  } finally {
    if (els.btnAutofillPlan) { els.btnAutofillPlan.disabled = false; els.btnAutofillPlan.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M11 3l1.7 4.3L17 9l-4.3 1.7L11 15l-1.7-4.3L5 9l4.3-1.7L11 3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg> Auto-fill plan (AI)'; }
  }
}

function onBuildPrompt() {
  const t = getSelectedTrend();
  if (t) markTrendUsed(t.id);
  const used = loadUsed();
  const plan = readIdeaPlanFromUi();
  const learnings = summarizeChannelLearnings(5);
  const trendUrl = t?.url || t?.link || t?.source_url || (t ? trendFallbackUrl(t) : '');
  const collectedAt = t?.collectedAt || t?.collected_at || t?.published_at || t?.publishedAt || state.trendCache?.updated_at || t?.age || '';
  const evidence = {
    sourceUrl: trendUrl,
    collectedAt,
    sources: t ? [t.source, trendUrl].filter(Boolean) : [],
    confidence: t ? (t.confidence || ((t.sources && t.sources.length > 1) ? 'medium (multi-source)' : 'low (single source)')) : '',
    notes: (t?.snippet || '') + (learnings ? ('\\nChannel learnings (use to improve choice):\\n' + learnings) : '')
  };
  const prompt = buildDirectorPrompt({
    trend: t,
    creativeBrief: plan.creativeBrief,
    used,
    mode: state.settings.mode,
    plan: { ...plan, fitSummary: fitSummaryFromPlan(plan) },
    evidence
  });
  els.promptOutput.value = prompt;
  // mark manual edits as not auto-fill
  els.trendContext.dataset.autofill = '0';
  updatePromptMeta();
  addLog(`Director prompt built for "${t ? t.title : 'manual trend'}".`, 'ok');
  setValidationState('idle', 'Prompt built. Generate with Gemini or copy the prompt to an LLM, then paste/validate JSON.');
  updatePipelineProgress();
}

async function onGenerate() {
  let mode = state.settings.mode;
  if (mode !== 'gemini') {
    // Friendly UX: switch to Gemini mode automatically when user clicks Generate.
    state.settings = saveSettings({ mode: 'gemini' });
    const radio = document.getElementById('modeGemini');
    if (radio) radio.checked = true;
    updateModeUi();
    mode = 'gemini';
    addLog('Switched to Gemini mode.', 'ok');
  }
  const apiKey = (els.settingGeminiKey.value || state.settings.geminiKey || '').trim();
  if (!els.promptOutput.value.trim()) onBuildPrompt();
  const prompt = els.promptOutput.value.trim();
  const model = (els.settingGeminiModel?.value?.trim() || state.settings.geminiModel || 'gemini-3.5-flash-lite').trim();

  state.delivered = false;
  const generateLabel = els.btnGenerate.innerHTML;
  els.btnGenerate.disabled = true;
  els.btnGenerate.textContent = 'Generating...';
  const sourceLabel = apiKey ? `Gemini (${model})` : `server Gemini (${model})`;
  setValidationState('warn', `Calling ${sourceLabel}...`);
  addLog(`Calling ${sourceLabel}...`, 'warn');
  try {
    const jsonText = await generateWithGemini({ apiKey, model, prompt });
    els.jsonOutput.value = jsonText;
    updateJsonMeta(null);
    const parsed = tryParsePacket(jsonText);
    renderPacketSummary(parsed);
    onValidate();
    addLog('Gemini response received and JSON extracted.', 'ok');
  } catch (err) {
    setValidationState('err', `Gemini error: ${err.message}`);
    addLog(`Gemini error: ${err.message}`, 'err');
  } finally {
    els.btnGenerate.disabled = false;
    els.btnGenerate.innerHTML = generateLabel;
    updatePipelineProgress();
  }
}

function onValidate() {
  const raw = els.jsonOutput.value.trim();
  if (!raw) {
    setValidationState('warn', 'No JSON to validate. Paste a scene packet or generate one.');
    state.lastValidation = null;
    renderPacketSummary(null);
    updateJsonMeta(null);
    updatePipelineProgress();
    return null;
  }
  const parsed = safeParseJson(raw);
  if (!parsed.ok) {
    setValidationState('err', `Invalid JSON: ${parsed.error}`);
    state.lastValidation = { ok: false, errors: [parsed.error], warnings: [] };
    renderPacketSummary(null);
    updateJsonMeta({ ok: false, errors: 1, warnings: 0 });
    updatePipelineProgress();
    return null;
  }
  const result = validateScenePacket(parsed.value);
  state.lastValidation = result;
  renderPacketSummary(parsed.value);
  updateJsonMeta(result);

  if (result.ok && result.warnings.length === 0) {
    setValidationState('ok', 'Validation passed. Packet is ready to send or download.');
    addLog(`Packet validated OK (${parsed.value.scene_id || 'no scene_id'}).`, 'ok');
  } else if (result.ok) {
    setValidationState('warn', `Validation passed with ${result.warnings.length} warning(s): ${result.warnings[0]}`);
    addLog(`Packet validated with warnings: ${result.warnings[0]}`, 'warn');
  } else {
    const msg = result.errors[0];
    const more = result.errors.length > 1 ? ` (+${result.errors.length - 1} more)` : '';
    setValidationState('err', `Validation failed: ${msg}${more}`);
    addLog(`Validation failed: ${msg}`, 'err');
  }

  // collect props used for anti-repetition when packet is valid
  if (result.ok) {
    const props = Array.isArray(parsed.value?.timeline_payload?.props)
      ? parsed.value.timeline_payload.props.map(p => (p && (p.id || p.label || p.type)) || '').filter(Boolean)
      : [];
    if (props.length) markPropsUsed(props);
    if (parsed.value?.source_trend?.id) markTrendUsed(parsed.value.source_trend.id);
    refreshUsedHint();
  }
  updatePipelineProgress();
  return result.ok ? parsed.value : null;
}

function setValidationState(kind, text) {
  els.validationBar.className = 'validation-bar' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : kind === 'warn' ? ' warn' : '');
  els.validationIcon.textContent = kind === 'ok' ? 'OK' : kind === 'err' ? 'X' : kind === 'warn' ? '!' : '...';
  els.validationText.textContent = text;
}

function updatePromptMeta() {
  const n = els.promptOutput.value.length;
  els.promptMeta.textContent = `${n.toLocaleString()} chars`;
}

function updateJsonMeta(result) {
  if (!result) {
    const n = els.jsonOutput.value.trim().length;
    els.jsonMeta.textContent = n ? 'not validated' : 'empty';
    return;
  }
  if (result.ok) {
    els.jsonMeta.textContent = result.warnings.length ? `valid (${result.warnings.length} warnings)` : 'valid';
  } else {
    els.jsonMeta.textContent = `invalid (${result.errors.length} errors)`;
  }
}

function tryParsePacket(text) {
  const p = safeParseJson(text.trim());
  return p.ok && p.value && typeof p.value === 'object' ? p.value : null;
}

function renderPacketSummary(packet) {
  const p = packet;
  els.sumSceneId.textContent = p?.scene_id || '-';
  els.sumTrend.textContent = p?.source_trend?.title || '-';
  const fps = p?.timeline_payload?.fps;
  const frames = p?.timeline_payload?.total_frames;
  els.sumFrames.textContent = (fps || frames) ? ((fps ?? '-') + ' fps / ' + (frames ?? '-') + ' frames') : '-';
  const beats = p?.deep_direction?.beats?.length;
  els.sumBeats.textContent = typeof beats === 'number' ? String(beats) : '-';
  if (p?.timeline_payload) {
    const tl = p.timeline_payload;
    const parts = ['props','keyframes','camera_keys','sfx_keys'].map(k => `${k}:${Array.isArray(tl[k]) ? tl[k].length : 0}`);
    els.sumPayload.textContent = parts.join(' / ');
  } else {
    els.sumPayload.textContent = '-';
  }
  if (!els.jsonOutput.value.trim()) {
    els.sumValidation.textContent = 'empty';
    els.statPacket.textContent = 'Draft';
    els.statPacketMeta.textContent = 'No scene packet generated';
  } else if (state.lastValidation) {
    els.sumValidation.textContent = state.lastValidation.ok
      ? (state.lastValidation.warnings.length ? `valid (${state.lastValidation.warnings.length} warnings)` : 'valid')
      : `invalid (${state.lastValidation.errors.length} errors)`;
    els.statPacket.textContent = state.lastValidation.ok ? 'Valid' : 'Invalid';
    els.statPacketMeta.textContent = state.lastValidation.ok ? (p?.scene_id || 'Ready to send') : state.lastValidation.errors[0];
  } else {
    els.sumValidation.textContent = 'not validated';
    els.statPacket.textContent = 'Unvalidated';
    els.statPacketMeta.textContent = 'Validate before sending';
  }
}

function onPingStudio() {
  try {
    syncSettingsFromInputs(false);
    const url = state.settings.studioUrl || els.settingStudioUrl.value.trim();
    if (!url) throw new Error('Studio URL is not set. Configure it in Settings.');
    pingStudio({
      studioUrl: url,
      studioOrigin: state.settings.studioOrigin || els.settingStudioOrigin.value.trim()
    });
    setAck('warn', 'Checking Studio bridge...');
    els.navBridge.textContent = 'pinging';
  } catch (err) {
    addLog(err.message, 'err');
    setAck('err', 'Ping failed');
    els.navBridge.textContent = 'error';
  }
}

function handleStudioReady({ origin }) {
  // Studio announced ready or answered PING. If a packet send is still awaiting ACK,
  // keep that status visible; otherwise show the bridge as connected.
  if (state.delivered) return;
  const pill = els.ackText.textContent || '';
  if (/Waiting for ACK/i.test(pill)) return;
  setAck('ok', `Studio bridge ready (${origin}).`);
  els.navBridge.textContent = 'ready';
}

function handleStudioTimeout({ sceneId }) {
  state.delivered = false;
  setAck('err', `No ACK for ${sceneId}. Use Download JSON -> Studio Import if needed.`);
  els.navBridge.textContent = 'timeout';
  updatePipelineProgress();
}

function onOpenStudio() {
  try {
    syncSettingsFromInputs(false);
    const url = state.settings.studioUrl || els.settingStudioUrl.value.trim();
    if (!url) throw new Error('Studio URL is not set. Configure it in Settings.');
    openStudio(url);
    setAck('warn', 'Studio opened. Ready to send a packet.');
    els.navBridge.textContent = 'ready';
  } catch (err) {
    addLog(err.message, 'err');
    setAck('err', 'Open failed');
    els.navBridge.textContent = 'error';
  }
}

function onSendStudio() {
  try {
    syncSettingsFromInputs(false);
    const raw = els.jsonOutput.value.trim();
    if (!raw) throw new Error('No scene packet JSON to send.');

    // Validate before send
    const parsed = safeParseJson(raw);
    if (!parsed.ok) throw new Error(`Invalid JSON: ${parsed.error}`);
    const validation = validateScenePacket(parsed.value);
    state.lastValidation = validation;
    renderPacketSummary(parsed.value);
    updateJsonMeta(validation);
    if (!validation.ok) {
      setValidationState('err', `Cannot send: ${validation.errors[0]}`);
      throw new Error(`Packet failed validation: ${validation.errors[0]}`);
    }
    if (validation.warnings.length) {
      addLog(`Sending with warnings: ${validation.warnings[0]}`, 'warn');
    }

    const result = sendScenePacket({
      packetJson: raw,
      studioUrl: state.settings.studioUrl || els.settingStudioUrl.value.trim(),
      studioOrigin: state.settings.studioOrigin || els.settingStudioOrigin.value.trim()
    });
    state.delivered = false;
    setAck('warn', `Sent ${result.sceneId}. Waiting for ACK...`);
    els.navBridge.textContent = 'sent';
    updatePipelineProgress();
    els.btnSendStudio.disabled = true;
    setTimeout(() => { els.btnSendStudio.disabled = false; }, 600);
  } catch (err) {
    addLog(err.message, 'err');
    setAck('err', 'Send failed');
    els.navBridge.textContent = 'error';
  }
}

function handleAck({ ok, status, sceneId, error, raw }) {
  state.delivered = !!ok;
  if (ok) {
    const note = raw && raw.note ? String(raw.note) : '';
    const replaced = !!(raw && raw.replaced);
    const duplicate = !!(raw && raw.duplicate) || note === 'duplicate_ignored';
    const counts = raw && raw.counts && typeof raw.counts === 'object' ? raw.counts : null;
    const parts = [];
    if (counts) {
      if (counts.total_frames != null) parts.push(`${counts.total_frames}f`);
      if (counts.keyframes != null) parts.push(`${counts.keyframes} keys`);
      if (counts.props != null) parts.push(`${counts.props} props`);
      if (counts.camera_keys != null) parts.push(`${counts.camera_keys} cams`);
    }
    const detail = parts.length ? ` [${parts.join(', ')}]` : '';
    if (duplicate) {
      setAck('ok', `ACK: already up to date (${sceneId || 'scene'})${detail}`);
      els.navBridge.textContent = 'duplicate';
      els.statPacket.textContent = 'Delivered';
      els.statPacketMeta.textContent = `Studio already had this scene version${sceneId ? ` (${sceneId})` : ''}`;
    } else if (replaced || note === 'scene_updated') {
      setAck('ok', `ACK: updated in Studio (${sceneId || 'scene'})${detail}`);
      els.navBridge.textContent = 'updated';
      els.statPacket.textContent = 'Updated';
      els.statPacketMeta.textContent = `Studio replaced scene content${sceneId ? ` for ${sceneId}` : ''}${detail}`;
    } else {
      setAck('ok', `ACK: ${status} (${sceneId || 'scene'})${detail}`);
      els.navBridge.textContent = 'acked';
      els.statPacket.textContent = 'Delivered';
      els.statPacketMeta.textContent = `Studio ACK received for ${sceneId || 'scene'}${detail}`;
    }
  } else {
    setAck('err', `NACK/error: ${error || status || 'unknown'}`);
    els.navBridge.textContent = 'error';
  }
  updatePipelineProgress();
}

function setAck(kind, text) {
  els.ackDot.className = 'status-dot' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : kind === 'warn' ? ' warn' : '');
  els.ackText.textContent = text;
  if (els.ackPill) els.ackPill.dataset.state = kind || 'idle';
}

function addLog(message, level = '') {
  const empty = els.deliveryLog.querySelector('.log-empty');
  if (empty) empty.remove();
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  const time = document.createElement('span');
  time.className = 'log-time';
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const msg = document.createElement('span');
  msg.className = 'log-msg' + (level ? ` ${level}` : '');
  msg.textContent = message;
  entry.append(time, msg);
  els.deliveryLog.prepend(entry);
  // keep log bounded
  const entries = els.deliveryLog.querySelectorAll('.log-entry');
  if (entries.length > 80) entries[entries.length - 1].remove();
}

function onDownloadJson() {
  const raw = els.jsonOutput.value.trim();
  if (!raw) { addLog('No JSON to download.', 'warn'); return; }
  const parsed = safeParseJson(raw);
  const rawName = (parsed.ok && parsed.value?.scene_id) ? String(parsed.value.scene_id) : `scene-packet-${Date.now()}`;
  const name = rawName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || `scene-packet-${Date.now()}`;
  const blob = new Blob([raw], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  addLog(`Downloaded ${name}.json.`, 'ok');
}

async function copyText(text, successMsg) {
  const value = (text || '').trim();
  if (!value) { addLog('Nothing to copy.', 'warn'); return false; }
  try {
    await navigator.clipboard.writeText(value);
    addLog(successMsg, 'ok');
    return true;
  } catch {
    // fallback
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    addLog(successMsg, 'ok');
    return true;
  }
}

function flashButton(btn, label, ms = 1200) {
  if (!btn) return;
  const original = btn.innerHTML;
  btn.textContent = label;
  btn.disabled = true;
  setTimeout(() => {
    btn.innerHTML = original;
    btn.disabled = false;
  }, ms);
}

function onSaveSettings() {
  syncSettingsFromInputs(true);
  flashSettingsSaved('Saved');
  addLog('Settings saved to localStorage.', 'ok');
}

function syncSettingsFromInputs(persist) {
  const patch = {
    trendsCacheUrl: els.settingCacheUrl.value.trim() || './data/trends_cache.json',
    studioUrl: els.settingStudioUrl.value.trim(),
    studioOrigin: els.settingStudioOrigin.value.trim(),
    geminiKey: els.settingGeminiKey.value.trim(),
    geminiModel: els.settingGeminiModel.value.trim() || 'gemini-3.5-flash-lite',
    mode: document.querySelector('input[name="genMode"]:checked')?.value || 'prompt'
  };
  // normalize origin if studioOrigin is empty but URL is set
  if (!patch.studioOrigin && patch.studioUrl) {
    patch.studioOrigin = safeOrigin(patch.studioUrl);
    els.settingStudioOrigin.value = patch.studioOrigin;
  }
  state.settings = persist ? saveSettings(patch) : { ...state.settings, ...patch };
  updateKeyStatus();
  updateModeUi();
  updateBridgeTarget();
}

function flashSettingsSaved(msg) {
  els.settingsSaved.textContent = `${msg} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function setPipeState(el, stateName) {
  if (!el) return;
  el.className = 'pipe-step' + (stateName ? ` ${stateName}` : '');
  el.dataset.state = stateName || 'idle';
}

function updatePipelineProgress() {
  const hasCache = state.trends.length > 0;
  const hasPrompt = !!(els.promptOutput && els.promptOutput.value.trim());
  const hasPacket = !!(els.jsonOutput && els.jsonOutput.value.trim());
  const validated = !!(state.lastValidation && state.lastValidation.ok);
  const delivered = !!state.delivered;

  const collect = hasCache ? 'done' : 'active';

  let direct = '';
  if (delivered || validated || hasPacket || hasPrompt) direct = 'done';
  else if (hasCache) direct = 'active';

  let send = '';
  if (delivered) send = 'done';
  else if (validated) send = 'active';

  setPipeState(els.pipeCollect, collect);
  setPipeState(els.pipeDirect, direct);
  setPipeState(els.pipeSend, send);
}

function refreshUsedHint() {
  const used = loadUsed();
  const nT = used.trends.length;
  const nP = used.props.length;
  els.btnResetUsed.title = `Clear anti-repetition memory (${nT} trends, ${nP} props)`;
}

function loadSamplePacket() {
  const t = getSelectedTrend() || { id: 'manual', title: 'Manual trend', region: 'GLOBAL', score: 0 };
  const sceneId = buildSceneId(t.title);
  const sample = {
    protocol: 'stickman-studio-bus',
    version: '1.0',
    event: 'DIRECTOR_SCENE_READY',
    scene_id: sceneId,
    timestamp: new Date().toISOString(),
    source_trend: { id: t.id, title: t.title, region: t.region, score: t.score },
    deep_direction: {
      visual_metaphor: 'A rising fuel-price pump turns into a heavy barbell the stickman must lift while the ground (cost of living) cracks underneath.',
      hook_psychology: 'First 2 seconds show an exaggerated price jump and a near-fall, creating instant recognition + tension before the punchline.',
      beats: [
        { beat: 1, name: 'The Hook', frames: [0, 60], action_detail: 'Stickman walks in confident, sees fuel pump price slam upward; head snaps, body recoil (anticipation).', rig_cues: 'head snap, spineCtrl lean back, lHa/rHa reach; foot pin lFo/rFo.', camera: { zoom: 1.15, shake: 0 }, sfx: [{ frame: 8, cue: 'whoosh' }, { frame: 24, cue: 'price_ding' }] },
        { beat: 2, name: 'Escalation', frames: [61, 132], action_detail: 'Pump grows heavy; stickman lifts with strain, knees wobble, smear on fast pull.', rig_cues: 'lEl/rEl pole flip for lift, lKn/rKn bend, IK pin feet, spineCtrl compress then extend.', camera: { zoom: 1.0, shake: 2 }, sfx: [{ frame: 78, cue: 'strain' }, { frame: 110, cue: 'rattle' }] },
        { beat: 3, name: 'Climax', frames: [133, 204], action_detail: 'Price spikes again; stickman almost drops pump, hitstop on impact, then recovers.', rig_cues: 'hitstop 4 frames at 150; follow-through on arms; hip drop; hand-socket prop grip.', camera: { zoom: 1.2, shake: 5 }, sfx: [{ frame: 150, cue: 'impact' }, { frame: 154, cue: 'hitstop_release' }] },
        { beat: 4, name: 'Punchline/Loop', frames: [205, 240], action_detail: 'Stickman shrugs with empty wallet prop and loops a tired idle.', rig_cues: 'return to idle pose, subtle spineCtrl breathing loop, lHa holds wallet prop.', camera: { zoom: 1.0, shake: 0 }, sfx: [{ frame: 220, cue: 'pop' }] }
      ],
      cover_blueprint: { best_frame: 150, headline: 'BEI IMEPANDA TENA', aspect_ratios: ['9:16', '4:5'] }
    },
    timeline_payload: {
      fps: 24,
      total_frames: 240,
      props: [
        { id: 'fuel_pump', type: 'shape', label: 'Fuel pump', spawn_frame: 0 },
        { id: 'wallet_empty', type: 'shape', label: 'Empty wallet', spawn_frame: 205 }
      ],
      keyframes: [
        { frame: 0, pose: 'idle', note: 'start' },
        { frame: 24, pose: 'recoil', note: 'price jump reaction' },
        { frame: 78, pose: 'lift_strain', note: 'heavy lift' },
        { frame: 150, pose: 'impact_hold', note: 'hitstop impact' },
        { frame: 205, pose: 'shrug_idle', note: 'punchline loop start' },
        { frame: 240, pose: 'shrug_idle', note: 'loop end' }
      ],
      camera_keys: [
        { frame: 0, zoom: 1.15, shake: 0 },
        { frame: 61, zoom: 1.0, shake: 2 },
        { frame: 133, zoom: 1.2, shake: 5 },
        { frame: 205, zoom: 1.0, shake: 0 }
      ],
      sfx_keys: [
        { frame: 8, cue: 'whoosh' },
        { frame: 24, cue: 'price_ding' },
        { frame: 78, cue: 'strain' },
        { frame: 150, cue: 'impact' },
        { frame: 220, cue: 'pop' }
      ]
    }
  };
  els.jsonOutput.value = JSON.stringify(sample, null, 2);
  state.lastValidation = null;
  updateJsonMeta(null);
  renderPacketSummary(sample);
  setValidationState('warn', 'Sample loaded. Click Validate JSON to confirm schema.');
  addLog('Sample scene packet loaded.', 'ok');
}








