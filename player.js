'use strict';
/*
 * Choir rehearsal player
 * ----------------------
 * Multi-stem Web Audio player: one MP3 per track, a tick box and volume slider per track,
 * pitch-preserving speed control, and a start/end loop.
 *
 * The design (one shared engine, all per-piece differences held in a JSON file; every stem started
 * against the same AudioContext clock; SoundTouch loaded lazily; audio-clock loop boundary with a
 * short pause) follows the published architecture notes for Andrew Pierce's Handel "Dixit Dominus"
 * rehearsal player (https://polypolis.com/music/dixit-dominus/methods/, CC BY 4.0).
 * This file is an independent implementation, not a copy of that player's source.
 */

const CONTENT_ORIGIN = 'https://ajfhodgson.github.io';
const MASTER_GAIN = 1;
const LOOP_PAUSE_MS = 500;
const DEFAULT_PERCENT_FIRST = 30;    // the top ("Tutti") track starts quieter
const DEFAULT_PERCENT_OTHER = 70;
// Pitch-preserving speed control (SoundTouchJS, bundled unmodified in vendor/soundtouch/).
// It is loaded only when the speed is first changed, so normal-speed playback never touches it.
const SOUNDTOUCH_MODULE = './vendor/soundtouch/index.js';
const SOUNDTOUCH_PROCESSOR = 'vendor/soundtouch/soundtouch-processor.js';
const SKIP_SECONDS = 5;
const MIN_LOOP_SECONDS = 1;

const $ = id => document.getElementById(id);
const el = {
  play: $('play'), seek: $('seek'), track: $('track'), loopBand: $('loopBand'),
  current: $('current'), total: $('total'), status: $('status'),
  mixer: $('mixer'), resetMix: $('resetMix'), app: $('app'), warning: $('warning'),
  speed: $('speed'), speedOut: $('speedOut'), speedReset: $('speedReset'),
  setA: $('setA'), setB: $('setB'), loopOn: $('loopOn'), loopClear: $('loopClear'), loopInfo: $('loopInfo'),
  title: $('title'), subtitle: $('subtitle'), credits: $('creditsList'),
  toStart: $('toStart'), back: $('back'), fwd: $('fwd'),
};

let pieces = [], piece = null, duration = 0;
let ctx = null, mixBus = null, master = null, stretch = null, SoundTouchNode = null;
let buffers = {}, gains = {}, sources = {}, rows = {}, mix = {};
let boundaryNode = null, boundaryGain = null;
// loading ready playing paused loopwait ended error  (+ starting, while Play is being set up)
let state = 'loading';
let position = 0, startOffset = 0, startContextTime = 0, tempo = 1;
let loopA = null, loopB = null, loopTimer = null, raf = null;
let loadGeneration = 0, startBusy = false, scrubbing = false, resumeAfterScrub = false;

/* ---------- small helpers ---------- */

function setStatus(msg, bad = false) { el.status.textContent = msg; el.status.classList.toggle('bad', !!bad); }
function fmt(sec) {
  sec = Math.max(0, Number(sec) || 0);
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const BUTTON_LABELS = { playing: '❚❚ Pause', loopwait: '❚❚ Pause', ended: '↻ Replay', error: '↻ Retry' };
function setState(next, msg = null) {
  state = next;
  el.play.textContent = BUTTON_LABELS[next] || '▶ Play';
  if (msg !== null) setStatus(msg);
}
function scorePosition() {
  if (state !== 'playing' || !ctx) return position;
  if (ctx.currentTime < startContextTime) return startOffset;
  return clamp(startOffset + (ctx.currentTime - startContextTime) * tempo, 0, duration);
}

/* ---------- mixer ---------- */

const prefsKey = () => `choirMixV2:${piece.id}`;
function loadPrefs() {
  try { const p = JSON.parse(localStorage.getItem(prefsKey()) || '{}'); return p && typeof p === 'object' ? p : {}; }
  catch { return {}; }
}
function savePrefs() {
  try {
    const out = {};
    for (const s of piece.stems) out[s.key] = mix[s.key].volume;
    localStorage.setItem(prefsKey(), JSON.stringify(out));
  } catch { /* storage blocked: the mixer simply won't be remembered */ }
}
const defaultPercent = s => s.default_percent;

// The first-listed track is special (typically "Tutti + accompaniment"): it can be on or off by itself.
// Of all the OTHER tracks only one may be on at a time, so at most two tracks ever play together.
// (Many simultaneous full-level tracks overload a device, or add up past full scale and distort.)
function stemGain(s) {
  const m = mix[s.key];
  return m.on ? m.volume / 100 : 0;
}
function applyGains() {
  if (!ctx) return;
  for (const s of piece.stems) if (gains[s.key]) gains[s.key].gain.setTargetAtTime(stemGain(s), ctx.currentTime, .02);
}
function refreshMixerUI() {
  for (const s of piece.stems) {
    const m = mix[s.key], r = rows[s.key];
    r.check.checked = m.on;
    r.range.value = m.volume;
    r.out.textContent = `${Math.round(m.volume)}%`;
    r.row.classList.toggle('silent', !m.on);
  }
  applyGains();
}
function setTrackOn(index, on) {
  piece.stems.forEach((s, j) => {
    if (j === index) mix[s.key].on = on;
    else if (on && index > 0 && j > 0) mix[s.key].on = false;   // ticking one part un-ticks the other parts
  });
  refreshMixerUI();
}
function renderMixer() {
  el.mixer.replaceChildren();
  rows = {}; mix = {};
  const saved = loadPrefs();
  piece.stems.forEach((s, i) => {
    const v = Number(saved[s.key]);
    // Start with only the top track on.
    mix[s.key] = { volume: Number.isFinite(v) ? clamp(v, 0, 100) : defaultPercent(s), on: i === 0 };
    const row = document.createElement('div'); row.className = i === 0 ? 'channel main' : 'channel';
    const check = document.createElement('input'); Object.assign(check, { type: 'checkbox', id: `on-${i}` });
    const label = document.createElement('label'); label.htmlFor = check.id; label.textContent = s.label;
    const range = document.createElement('input');
    Object.assign(range, { type: 'range', id: `vol-${i}`, min: 0, max: 100, step: 1 });
    range.setAttribute('aria-label', `${s.label} volume`);
    const out = document.createElement('output'); out.htmlFor = range.id;
    row.append(check, label, range, out);
    el.mixer.appendChild(row);
    rows[s.key] = { row, check, range, out };

    check.addEventListener('change', () => setTrackOn(i, check.checked));
    // After a mouse/touch click give up focus, so Space then means play/pause rather than "tick again".
    check.addEventListener('click', e => { if (e.detail > 0) check.blur(); });
    range.addEventListener('input', () => { mix[s.key].volume = Number(range.value); savePrefs(); refreshMixerUI(); });
  });
  refreshMixerUI();
}
function resetMixer() {
  piece.stems.forEach((s, i) => { mix[s.key] = { volume: defaultPercent(s), on: i === 0 }; });
  try { localStorage.removeItem(prefsKey()); } catch { /* ignore */ }
  refreshMixerUI();
}

/* ---------- timeline & loop display ---------- */

function loopBounds() { return { a: loopA ?? 0, b: loopB ?? duration }; }
function loopValid() { const { a, b } = loopBounds(); return b - a >= MIN_LOOP_SECONDS; }
function renderTimeline(t) {
  const x = clamp(t, 0, duration);
  el.seek.value = x;
  el.current.textContent = fmt(x);
  el.track.style.setProperty('--pct', `${duration ? 100 * x / duration : 0}%`);
}
function renderLoopUI() {
  const active = loopA !== null || loopB !== null || el.loopOn.checked;
  if (!active || !duration) {
    el.loopBand.style.display = 'none';
    el.loopInfo.textContent = '';
    el.loopInfo.hidden = true;
    return;
  }
  const { a, b } = loopBounds();
  el.loopBand.style.display = 'block';
  el.loopBand.style.left = `${100 * a / duration}%`;
  el.loopBand.style.width = `${100 * Math.max(0, b - a) / duration}%`;
  el.loopInfo.textContent = `${loopA === null ? 'start' : fmt(a)} – ${loopB === null ? 'end' : fmt(b)}`;
  el.loopInfo.hidden = false;
}

/* ---------- audio graph ---------- */

function ensureContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // iOS: let Web Audio play even when the ring/silent switch is set to silent.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ignore */ }
  }
  if (mixBus) return ctx;
  mixBus = ctx.createGain();
  for (const s of piece.stems) { gains[s.key] = ctx.createGain(); gains[s.key].connect(mixBus); }
  master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  mixBus.connect(master);
  return ctx;
}
function resetGraph() {
  disconnectStretch();
  for (const n of [mixBus, master, ...Object.values(gains)]) { try { n?.disconnect(); } catch { /* ignore */ } }
  mixBus = master = null; gains = {};
}
function disconnectStretch() { try { stretch?.disconnect(); } catch { /* ignore */ } stretch = null; }
function stopSources() {
  cancelBoundary();
  for (const src of Object.values(sources)) { try { src.onended = null; src.stop(); src.disconnect(); } catch { /* ignore */ } }
  sources = {};
}
async function ensureSoundTouch() {
  if (SoundTouchNode) return true;
  setStatus('Loading pitch-preserving speed control…');
  try {
    ensureContext();
    const mod = await import(SOUNDTOUCH_MODULE);
    await mod.SoundTouchNode.register(ctx, SOUNDTOUCH_PROCESSOR);
    SoundTouchNode = mod.SoundTouchNode;
    setStatus('Speed control ready.');
    return true;
  } catch (e) {
    console.error(e);
    setStatus('Speed control could not load; staying at 100%.', true);
    return false;
  }
}
// At 100% the mix goes straight to the master; otherwise through the SoundTouch time-stretcher.
async function buildOutputChain() {
  disconnectStretch();
  try { mixBus.disconnect(); } catch { /* ignore */ }
  if (Math.abs(tempo - 1) < .0001) { mixBus.connect(master); return; }
  if (!SoundTouchNode && !(await ensureSoundTouch())) throw new Error('Time-stretch engine unavailable');
  stretch = new SoundTouchNode({ context: ctx, outputChannelCount: 2 });
  // Sources play faster/slower (which shifts pitch); SoundTouch, given the same rate, cancels the pitch shift.
  stretch.playbackRate.value = tempo;
  stretch.pitch.value = 1;
  mixBus.connect(stretch);
  stretch.connect(master);
}

/* ---------- transport ---------- */

// A silent one-sample source scheduled on the audio clock fires 'ended' exactly at the loop/end boundary,
// so looping still works when the tab is in the background and requestAnimationFrame is throttled.
function cancelBoundary() {
  if (boundaryNode) { try { boundaryNode.onended = null; boundaryNode.stop(); boundaryNode.disconnect(); } catch { /* ignore */ } boundaryNode = null; }
  if (boundaryGain) { try { boundaryGain.disconnect(); } catch { /* ignore */ } boundaryGain = null; }
}
function scheduleBoundary() {
  cancelBoundary();
  if (state !== 'playing' || !ctx) return;
  const boundary = el.loopOn.checked ? loopBounds().b : duration;
  if (boundary <= scorePosition() + .01) { el.loopOn.checked ? beginLoopPause() : finishPiece(); return; }
  const node = ctx.createBufferSource();
  node.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
  const quiet = ctx.createGain(); quiet.gain.value = 0;
  node.connect(quiet); quiet.connect(ctx.destination);
  boundaryNode = node; boundaryGain = quiet;
  node.onended = () => {
    if (boundaryNode !== node || state !== 'playing') return;
    const t = scorePosition();
    if (el.loopOn.checked) { t >= loopBounds().b - .1 ? beginLoopPause() : scheduleBoundary(); }
    else if (t >= duration - .1) finishPiece();
    else scheduleBoundary();
  };
  node.start(Math.max(ctx.currentTime + .001, startContextTime + (boundary - startOffset) / tempo));
}
async function startAt(offset) {
  // resume() and SoundTouch setup are async: ignore a second Play until this one is done.
  if (startBusy || state === 'loading' || state === 'error') return;
  startBusy = true; el.play.disabled = true;
  const serial = loadGeneration;
  setState('starting', 'Starting…');
  try {
    if (offset >= duration - .01) offset = 0;
    clearTimeout(loopTimer); loopTimer = null;
    stopSources(); ensureContext(); await ctx.resume();
    if (serial !== loadGeneration) return;
    position = clamp(offset, 0, duration); startOffset = position;
    await buildOutputChain();
    if (serial !== loadGeneration) return;
    const when = ctx.currentTime + .05;
    startContextTime = when;
    for (const s of piece.stems) {
      const src = ctx.createBufferSource();
      src.buffer = buffers[s.key];
      src.playbackRate.value = tempo;
      src.connect(gains[s.key]);
      src.start(when, position);
      sources[s.key] = src;
    }
    applyGains();
    setState('playing', tempo === 1 ? 'Playing' : `Playing · ${Math.round(tempo * 100)}% speed`);
    scheduleBoundary(); tick();
  } catch (e) {
    console.error('Playback could not start:', e);
    if (serial === loadGeneration) { stopSources(); disconnectStretch(); setState('paused', 'Playback could not start. Press Play to retry.'); }
  } finally {
    startBusy = false;
    if (state !== 'loading') el.play.disabled = false;
  }
}
function pause() {
  if (state === 'loopwait') { clearTimeout(loopTimer); loopTimer = null; setState('paused', 'Paused.'); renderTimeline(position); return; }
  if (state !== 'playing') return;
  position = scorePosition();
  stopSources(); disconnectStretch();
  setState('paused', 'Paused.');
  renderTimeline(position);
}
async function togglePlayback() {
  if (state === 'error') { loadPiece(piece); return; }
  if (state === 'loading' || state === 'starting' || startBusy) return;
  if (state === 'playing' || state === 'loopwait') { pause(); return; }
  if (state === 'ended') position = 0;
  await startAt(position);
}
async function seekTo(t, resume = false) {
  const was = state === 'playing';
  if (was) pause();
  position = clamp(t, 0, duration);
  if (state === 'ended' && position < duration - .01) setState('paused', 'Ready.');
  renderTimeline(position);
  if (resume || was) await startAt(position);
}
function beginLoopPause() {
  const { a } = loopBounds();
  position = a; stopSources(); disconnectStretch();
  setState('loopwait', 'Loop: pausing before the repeat…');
  renderTimeline(position);
  loopTimer = setTimeout(() => {
    loopTimer = null;
    if (el.loopOn.checked) startAt(a); else setState('paused', 'Paused.');
  }, LOOP_PAUSE_MS);
}
function finishPiece() {
  stopSources(); disconnectStretch();
  position = duration; renderTimeline(position);
  setState('ended', 'Finished.');
}
function tick() {
  cancelAnimationFrame(raf);
  const frame = () => {
    if (state !== 'playing') return;
    const t = scorePosition();
    renderTimeline(t);
    if (el.loopOn.checked && t >= loopBounds().b - .01) { beginLoopPause(); return; }
    if (t >= duration - .01) { finishPiece(); return; }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

/* ---------- speed ---------- */

async function setTempo(requested) {
  const was = state === 'playing', t = scorePosition();
  if (was) pause();
  if (Math.abs(requested - 1) > .0001 && !(await ensureSoundTouch())) requested = 1;
  tempo = requested;
  el.speed.value = tempo;
  el.speedOut.textContent = `${Math.round(tempo * 100)}%`;
  if (was) await startAt(t);
}

/* ---------- loop controls ---------- */

function afterLoopChange() {
  renderLoopUI();
  if (state === 'playing') scheduleBoundary();
}
function setLoopPoint(which) {
  if (!duration) return;
  const t = Math.round(scorePosition() * 10) / 10;
  if (which === 'a') {
    if (t > duration - MIN_LOOP_SECONDS) { setStatus('Choose a start point earlier in the piece.', true); return; }
    loopA = t;
    if (loopB !== null && loopB - loopA < MIN_LOOP_SECONDS) loopB = null;
  } else {
    if (t < MIN_LOOP_SECONDS) { setStatus('Play a little further before setting the end point.', true); return; }
    loopB = t;
    if (loopA !== null && loopB - loopA < MIN_LOOP_SECONDS) loopA = null;
  }
  afterLoopChange();
}

/* ---------- loading ---------- */

async function loadPiece(p) {
  const serial = ++loadGeneration;
  clearTimeout(loopTimer); loopTimer = null; cancelAnimationFrame(raf);
  stopSources(); resetGraph();
  buffers = {}; piece = p; duration = 0; position = 0; tempo = 1;
  loopA = loopB = null; el.loopOn.checked = false;
  el.speed.value = 1; el.speedOut.textContent = '100%';
  el.play.disabled = true; el.seek.disabled = true;
  setState('loading', 'Loading…');
  document.title = `${p.title} — rehearsal player`;
  el.title.textContent = p.title;
  el.subtitle.textContent = p.subtitle; el.subtitle.hidden = !p.subtitle;
  el.credits.replaceChildren();
  for (const c of p.credits) { const li = document.createElement('li'); li.textContent = c; el.credits.appendChild(li); }
  el.mixer.replaceChildren();
  renderTimeline(0); renderLoopUI(); el.total.textContent = '0:00';
  try {
    ensureContext();
    const n = p.stems.length;
    setStatus(`Loading audio… 0/${n}`);
    // Download every stem at once, but decode one at a time to keep peak memory down on phones.
    const downloads = p.stems.map(s => fetch(s.file, { cache: 'force-cache' }).then(r => {
      if (!r.ok) throw new Error(`${s.file}: HTTP ${r.status}`);
      return r.arrayBuffer();
    }));
    downloads.forEach(d => d.catch(() => {})); // surfaced below; avoids stray "unhandled rejection" noise
    for (let i = 0; i < n; i++) {
      const bytes = await downloads[i];
      if (serial !== loadGeneration) return;
      const decoded = await ctx.decodeAudioData(bytes);
      if (serial !== loadGeneration) return;
      buffers[p.stems[i].key] = decoded;
      setStatus(`Loading audio… ${i + 1}/${n}`);
    }
    duration = Math.max(...p.stems.map(s => buffers[s.key].duration));
    el.seek.max = duration; el.seek.disabled = false;
    el.total.textContent = fmt(duration);
    renderMixer(); renderTimeline(0); renderLoopUI();
    el.play.disabled = false;
    setState('ready', 'Ready.');
  } catch (e) {
    if (serial !== loadGeneration) return;
    console.error(e);
    setState('error', `Could not load the audio (${e.message}). Check your connection, then tap Retry.`);
    el.status.classList.add('bad');
    el.play.disabled = false;
  }
}

/* ---------- events ---------- */

el.play.addEventListener('click', togglePlayback);
el.resetMix.addEventListener('click', () => piece && resetMixer());
el.toStart.addEventListener('click', () => seekTo(0));
el.back.addEventListener('click', () => seekTo(scorePosition() - SKIP_SECONDS));
el.fwd.addEventListener('click', () => seekTo(scorePosition() + SKIP_SECONDS));

el.speed.addEventListener('input', () => { el.speedOut.textContent = `${Math.round(Number(el.speed.value) * 100)}%`; });
el.speed.addEventListener('change', () => setTempo(Number(el.speed.value)));
el.speedReset.addEventListener('click', () => setTempo(1));

el.setA.addEventListener('click', () => setLoopPoint('a'));
el.setB.addEventListener('click', () => setLoopPoint('b'));
el.loopClear.addEventListener('click', () => { loopA = loopB = null; el.loopOn.checked = false; afterLoopChange(); });
el.loopOn.addEventListener('click', e => { if (e.detail > 0) el.loopOn.blur(); });
el.loopOn.addEventListener('change', () => {
  if (el.loopOn.checked && !loopValid()) {
    el.loopOn.checked = false;
    setStatus('The loop needs to be at least a second long.', true);
    return;
  }
  renderLoopUI();
  if (el.loopOn.checked) {
    const { a, b } = loopBounds(), t = scorePosition();
    if (t < a || t >= b) { seekTo(a, state === 'playing'); return; }
  }
  if (state === 'playing') scheduleBoundary();
});

// Timeline: pause on the first drag movement, seek on release, resume if it was playing.
el.seek.addEventListener('input', () => {
  const v = Number(el.seek.value);
  if (!scrubbing) { scrubbing = true; resumeAfterScrub = state === 'playing'; if (state === 'playing') pause(); }
  position = v; renderTimeline(v);
});
el.seek.addEventListener('change', () => {
  const resume = resumeAfterScrub;
  scrubbing = false; resumeAfterScrub = false;
  seekTo(Number(el.seek.value), resume);
});

// Space = play/pause, arrows = skip. Space is also swallowed on keyup so a focused button isn't "clicked" too.
function shortcutTarget(e) {
  const t = e.target, tag = t.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return false;
  if (tag === 'INPUT' && t.type !== 'range') return false;
  return true;
}
document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || !shortcutTarget(e)) return;
  const onOtherRange = e.target.tagName === 'INPUT' && e.target !== el.seek;
  if (e.code === 'Space') { e.preventDefault(); togglePlayback(); }
  else if (e.key === 'ArrowLeft' && !onOtherRange) { e.preventDefault(); el.back.click(); }
  else if (e.key === 'ArrowRight' && !onOtherRange) { e.preventDefault(); el.fwd.click(); }
});
document.addEventListener('keyup', e => { if (e.code === 'Space' && shortcutTarget(e)) e.preventDefault(); });

/* ---------- start-up ---------- */

const capitalise = k => k.charAt(0).toUpperCase() + k.slice(1);

// The player derives labels and starting volumes from stems; its piece identity is repository/folder.
function normalise(meta, pieceId, metadataUrl) {
  if (!meta || typeof meta !== 'object' || !Array.isArray(meta.stems) || !meta.stems.length) {
    throw new Error('"stems" must be a list with at least one track');
  }
  const seen = new Set();
  const stems = meta.stems.map((s, i) => {
    if (!s || typeof s.key !== 'string' || !s.key || typeof s.file !== 'string' || !s.file) {
      throw new Error(`track ${i + 1} needs both a "key" and a "file"`);
    }
    if (seen.has(s.key)) throw new Error(`the key “${s.key}” is used twice`);
    seen.add(s.key);
    const fileUrl = new URL(s.file, metadataUrl);
    const folderUrl = new URL('.', metadataUrl);
    const fileName = fileUrl.pathname.startsWith(folderUrl.pathname)
      ? fileUrl.pathname.slice(folderUrl.pathname.length)
      : '';
    if (fileUrl.origin !== folderUrl.origin || !fileName || fileName.includes('/')) {
      throw new Error(`track ${i + 1} file must refer to a file in the same folder`);
    }
    return { key: s.key, file: fileUrl.href, label: capitalise(s.key), default_percent: i === 0 ? DEFAULT_PERCENT_FIRST : DEFAULT_PERCENT_OTHER };
  });
  return {
    id: pieceId,
    title: String(meta.title || pieceId.split('/').pop()),
    subtitle: String(meta.subtitle || ''),
    credits: Array.isArray(meta.credits) ? meta.credits.map(String) : [],
    stems,
  };
}
function showWarning(heading, message) {
  document.title = 'Choir rehearsal player';
  el.title.textContent = heading;
  el.subtitle.hidden = true;
  el.app.hidden = true;
  el.warning.textContent = message;
  el.warning.hidden = false;
}
async function init() {
  if (location.protocol === 'file:') {
    // Browsers block fetch() of local files, so the page cannot work when opened straight from disk.
    showWarning('Please open this page through a web server',
      'Browsers block this player when index.html is opened directly from your disk (file://). ' +
      'Start a local server in this folder, e.g. run “py -m http.server 8000” (Windows) or “python3 -m http.server 8000”, ' +
      'then open the player using ?REPOSITORY/FOLDER, or use the copy published on GitHub Pages.');
    return;
  }
  let parts;
  try {
    parts = location.search.slice(1).split('/').map(decodeURIComponent);
  } catch {
    parts = [];
  }
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    showWarning('No piece chosen',
      'Add ?REPOSITORY/FOLDER to the address, for example …/choral-practice/?ccs-pieces-1/dixit.');
    return;
  }
  const [repo, folder] = parts;
  if (![repo, folder].every(part => /^[\w.-]+$/.test(part) && !part.startsWith('.'))) {
    showWarning('Piece not found', 'Repository and folder names may contain only letters, digits, "-", "_" and ".", and may not start with ".".');
    return;
  }
  const pieceId = `${repo}/${folder}`;
  const url = new URL(`${repo}/${folder}/metadata.json`, `${CONTENT_ORIGIN}/`).href;
  let meta;
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (r.status === 404) {
      showWarning('Piece not found',
        `There is no folder “${AUDIO_DIR}/${folder}/” containing a metadata.json file. Check the spelling in the address (names are case-sensitive).`);
      return;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    meta = await r.json();
  } catch (e) {
    console.error(e);
    showWarning('Could not read the piece', `There is a problem with ${url}: ${e.message}`);
    return;
  }
  let p;
  try { p = normalise(meta, pieceId, url); }
  catch (e) { showWarning('Could not read the piece', `There is a problem with ${url}: ${e.message}`); return; }
  el.warning.hidden = true;
  el.app.hidden = false;
  loadPiece(p);
}
init();
