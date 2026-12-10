/* Glyph Studio · Lyrics sync
   Reads SRT / VTT / LRC (or plain lines timed by tapping) and tells the renderer which text to show at each moment.
   Loaded before app.js: it registers hooks through window.GLYPH_PAGE, then wires its own panel once the page is ready. */
(function () {
  const KEY = 'glyph-sync-transcript-v1';
  const st = { raw: '', dmode: 'line', offset: 0, tapUnit: 'line', sep: 'space', big: 'centre', punct: 'remove' };
  const SEP = { none: '', space: ' ', dot: '·' };
  try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const saveState = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };

  let cues = [];      // [{start, end, text, words:[{text, start}]}], sorted, only lines with text
  let timed = [];     // cues that have a start time
  let format = '';

  /* ---------- parsing ---------- */
  const tsec = s => {               // "1:02:03,450" | "02:03.45" | "2:03"
    const p = s.trim().replace(',', '.').split(':').map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : p[0];
  };
  const clean = t => t.replace(/<[^>]*>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
  const splitWords = t => t.split(/\s+/).filter(Boolean).map(w => ({ text: w, start: null }));

  function parseSubs(text) {        // SRT and WebVTT
    const out = [];
    for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
      const lines = block.split('\n');
      const k = lines.findIndex(l => l.includes('-->'));
      if (k < 0) continue;
      const m = lines[k].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
      if (!m) continue;
      const body = clean(lines.slice(k + 1).join(' '));
      if (body) out.push({ start: tsec(m[1]), end: tsec(m[2]), text: body, words: splitWords(body) });
    }
    return out;
  }

  function parseLRC(text) {          // [mm:ss.xx]line, several stamps per line, <mm:ss.xx> word stamps, [offset:ms]
    const out = [];
    let off = 0;
    for (const line of text.replace(/\r/g, '').split('\n')) {
      const o = line.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
      if (o) { off = +o[1] / 1000; continue; }
      const stamps = [];
      let rest = line.replace(/^\s*((\[\d+:\d+(?:[.:]\d+)?\])\s*)+/, s => { s.replace(/\[(\d+:\d+(?:[.:]\d+)?)\]/g, (_, t) => stamps.push(tsec(t.split(':').length === 3 ? t.replace(/:(\d+)$/, '.$1') : t))); return ''; });
      if (!stamps.length) { const plain = clean(line); if (plain && !/^\s*\[[a-z]+:/i.test(line)) out.push({ start: null, end: null, text: plain, words: splitWords(plain) }); continue; }
      let words = [];
      if (/<\d+:\d+/.test(rest)) {   // enhanced LRC: <00:12.10>word <00:12.60>word
        const parts = rest.split(/<(\d+:\d+(?:\.\d+)?)>/);
        let t = null;
        for (let i = 0; i < parts.length; i++) {
          if (i % 2) { t = tsec(parts[i]); continue; }
          for (const [j, w] of parts[i].split(/\s+/).filter(Boolean).entries()) words.push({ text: w, start: j === 0 ? t : null });
        }
        rest = parts.filter((_, i) => i % 2 === 0).join(' ');
      }
      const body = clean(rest);
      for (const s of stamps) out.push({ start: Math.max(0, s - off), end: null, text: body, words: body ? (words.length ? words.map(w => ({ text: w.text, start: w.start === null ? null : w.start - off + (s - stamps[0]) })) : splitWords(body)) : [] });
    }
    return out;
  }

  function parse(text) {
    const t = text.trim();
    if (!t) { format = ''; return []; }
    if (/^WEBVTT/.test(t) || /\d+:\d+[.,]\d+\s*-->/.test(t)) { format = /^WEBVTT/.test(t) ? 'VTT' : 'SRT'; return parseSubs(t); }
    if (/^\s*\[\d+:\d+(?:[.:]\d+)?\]/m.test(t)) { format = 'LRC'; return parseLRC(t); }
    format = 'text';
    return t.split(/\r?\n/).map(clean).filter(Boolean).map(l => ({ start: null, end: null, text: l, words: splitWords(l) }));
  }

  /* line ends and estimated word times */
  function finish(list) {
    const all = list.filter(c => c.start !== null).sort((a, b) => a.start - b.start);
    const dur = () => (window.GlyphApp && GlyphApp.video.duration) || 0;
    for (let i = 0; i < all.length; i++) {
      const c = all[i], next = all[i + 1];
      const until = next ? next.start : Math.max(c.start + 4, dur());
      c.until = until;                                   // the line stays on screen until the next one starts
      const span = Math.max(.3, Math.min((c.end ?? until) - c.start, .45 * c.words.length + .05 * c.text.length + .6));
      // words without their own time share the line by length, between the known word times
      const W = c.words, known = W.map(w => w.start);
      if (W.length) { if (known[0] === null) known[0] = c.start; }
      let a = 0;
      while (a < W.length) {
        let b = a + 1;
        while (b < W.length && known[b] === null) b++;
        const t0 = known[a], t1 = b < W.length ? known[b] : c.start + span;
        const len = W.slice(a, b).reduce((s, w) => s + w.text.length + 1, 0);
        let acc = 0;
        for (let k = a; k < b; k++) { W[k].t = t0 + (t1 - t0) * acc / len; acc += W[k].text.length + 1; }
        a = b;
      }
      let ch = 0;
      for (const w of W) { w.c0 = ch; w.n = [...w.text].length; ch += w.n; }
    }
    return all.filter(c => c.text);
  }

  function rebuild() {
    cues = parse(st.raw).filter(c => c.text || c.start !== null);
    timed = finish(cues);
    cues = cues.filter(c => c.text);
    renderCues();
    info();
    if (window.GlyphApp) GlyphApp.redraw();
  }

  /* ---------- what to show at time t ---------- */
  function cueAt(tt) {
    let lo = 0, hi = timed.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (timed[m].start <= tt) { k = m; lo = m + 1; } else hi = m - 1; }
    return k;
  }
  function frameText(t) {
    if (tapping || !timed.length) return null;
    const tt = t - st.offset, k = cueAt(tt);
    if (k < 0) return null;                                  // before the first line: the "Before lyrics" text
    const c = timed[k];
    if (tt >= c.until) return null;                          // a blank stamp ended this line: instrumental gap
    let wi = 0;
    for (let i = 0; i < c.words.length; i++) if (c.words[i].t <= tt) wi = i;
    const w = c.words[wi], sep = SEP[st.sep] ?? ' ';
    // the big word: fades in as it is sung, the one before swells and fades out; the last word of a line fades after a while
    let big = null;
    if (st.big !== 'off' && w) {
      big = { text: w.text, a: tt - w.t, pos: st.big, out: wi === c.words.length - 1 ? Math.max(0, tt - w.t - 1.6) : 0 };
      let pw = wi > 0 ? c.words[wi - 1] : null;
      if (!pw && k > 0 && timed[k - 1].until >= c.start - .05) { const pc = timed[k - 1]; pw = pc.words[pc.words.length - 1]; }
      if (pw && big.a < .3) { big.prev = pw.text; big.pa = big.a; }
    }
    /* thin punctuation (, ' ? .) repeats down the picture as faint diagonal stripes, so by default the picture text leaves it out */
    const strip = st.punct !== 'keep', bare = t => strip ? t.replace(/[^\p{L}\p{N}]/gu, '') : t;
    if (st.dmode === 'word' && w) return { word: bare(w.text) || w.text, hi: null, lineAge: tt - w.t, big };
    let text = c.text, hi = null;
    if (strip) {
      const parts = c.words.map(x => bare(x.text));
      text = parts.filter(Boolean).join(' ');
      if (st.dmode === 'karaoke' && w && parts[wi]) { let c0 = 0, k = 0; for (let i = 0; i < wi; i++) if (parts[i]) { c0 += [...parts[i]].length; k++; } hi = [c0 + k * sep.length, [...parts[wi]].length]; }
    } else if (st.dmode === 'karaoke' && w) hi = [w.c0 + wi * sep.length, w.n];
    return { word: text || c.text, wsep: sep, hi, lineAge: tt - c.start, big };
  }

  window.GLYPH_PAGE = {
    storageKey: 'glyph-sync-v1',
    modes: [['vword', 'Vivid word'], ['word', 'Word']],
    hooks: { frameText, extraChars: () => cues.map(c => c.text).join('') + '·' }
  };

  /* ---------- panel ---------- */
  const $ = id => document.getElementById(id);
  const fmt = t => t === null || t === undefined ? '--:--' : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  const lrcT = t => { t = Math.max(0, t); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`; };
  const DHINT = { line: 'The whole current line fills the picture.', word: 'Only the word being sung or spoken fills the picture.', karaoke: 'The current line fills the picture; the current word lights up.' };

  function info() {
    const n = cues.length, nt = timed.length;
    const L = k => `${k} line${k === 1 ? '' : 's'}`;
    $('txInfo').textContent = !n ? 'No lyrics yet.' : !nt ? `${L(n)}, not timed yet: press Tap to sync.` : `${L(n)} from ${format}${nt < n ? `, ${n - nt} still to time: press Tap to sync to continue` : ''}.`;
  }

  function renderCues() {
    const ol = $('cues');
    ol.innerHTML = cues.map((c, i) => `<li data-i="${i}"><button class="ct" data-seek="${i}" ${c.start === null ? 'disabled' : ''}>${fmt(c.start)}</button><span class="cx"></span><span class="nudge"><button data-n="${i}" data-d="-0.1" aria-label="Earlier">−</button><button data-n="${i}" data-d="0.1" aria-label="Later">+</button></span></li>`).join('');
    ol.querySelectorAll('.cx').forEach((el, i) => { el.textContent = cues[i].text; });
    lastOn = -2;
  }

  /* timed lyrics written back as LRC so the text box stays the single source of truth */
  function toLRC(withWords) {
    return cues.map(c => {
      if (c.start === null) return c.text;
      const wordT = withWords && c.words.some((w, i) => i > 0 && w.start !== null);
      const body = wordT ? c.words.map(w => (w.start !== null ? `<${lrcT(w.start)}>` : '') + w.text).join(' ') : c.text;
      return `[${lrcT(c.start)}]${body}`;
    }).join('\n') + '\n';
  }
  function toSRT() {
    const ts = t => { const ms = Math.round(Math.max(0, t) * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
    return timed.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end ?? c.until)}\n${c.text}\n`).join('\n');
  }
  function setRaw(text) { st.raw = text; $('tx').value = text; saveState(); rebuild(); }

  /* ---------- tap to sync ---------- */
  let tapping = false, targets = [], tapIdx = 0, wasMuted = true;
  function tapLabel() {
    const tgt = targets[tapIdx];
    if (!tgt) { $('tapNext').textContent = 'All done. Press Finish.'; return; }
    if (st.tapUnit === 'word') {
      const c = tgt.cue, j = c.words.indexOf(tgt.w);
      $('tapNext').innerHTML = '';
      const pre = document.createElement('span'), cur = document.createElement('b'), post = document.createElement('span');
      pre.textContent = c.words.slice(0, j).map(w => w.text).join(' ') + (j ? ' ' : '');
      cur.textContent = tgt.w.text;
      post.textContent = (j < c.words.length - 1 ? ' ' : '') + c.words.slice(j + 1).map(w => w.text).join(' ');
      $('tapNext').append('Next word: ', pre, cur, post);
    } else $('tapNext').textContent = `Next line (${tapIdx + 1} of ${targets.length}): ${tgt.cue.text}`;
  }
  function startTap() {
    const vid = GlyphApp.video;
    if (!GlyphApp.isVideo) { GlyphApp.status('Open a video, or a photo and a song, first.'); return; }
    if (!cues.length) { GlyphApp.status('Paste the lyrics first, one line per row.'); return; }
    targets = [];
    let from = cues.findIndex(c => c.start === null);
    if (from <= 0) from = 0;                      // nothing or everything timed: start over
    for (const [i, c] of cues.entries()) {
      if (i < from) continue;
      c.start = null; c.end = null;
      for (const w of c.words) w.start = null;
      if (st.tapUnit === 'word') for (const w of c.words) targets.push({ cue: c, w }); else targets.push({ cue: c });
    }
    const resumeAt = from ? Math.max(0, cues[from - 1].start - 1) : 0;
    timed = finish(cues);
    tapIdx = 0; tapping = true;
    $('tapUnit').textContent = st.tapUnit;
    $('tapBar').classList.remove('hide');
    tapLabel();
    wasMuted = vid.muted; vid.muted = false; vid.loop = false;
    vid.currentTime = resumeAt; vid.play().catch(() => {});
    $('tapBtn').focus({ preventScroll: true });
    $('tapBar').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function tap() {
    if (!tapping || tapIdx >= targets.length) return;
    const t = GlyphApp.video.currentTime, tgt = targets[tapIdx];
    if (tgt.w) { tgt.w.start = t; if (tgt.cue.words[0] === tgt.w) tgt.cue.start = t; } else tgt.cue.start = t;
    tapIdx++;
    $('tapBtn').classList.remove('hit'); void $('tapBtn').offsetWidth; $('tapBtn').classList.add('hit');
    tapLabel();
  }
  function undoTap() {
    if (!tapping || !tapIdx) return;
    tapIdx--;
    const tgt = targets[tapIdx];
    if (tgt.w) { tgt.w.start = null; if (tgt.cue.words[0] === tgt.w) tgt.cue.start = null; } else tgt.cue.start = null;
    const v = GlyphApp.video;
    v.currentTime = Math.max(0, (tapIdx ? (targets[tapIdx - 1].w ? targets[tapIdx - 1].w.start : targets[tapIdx - 1].cue.start) : 0) - .5);
    tapLabel();
  }
  function stopTap() {
    if (!tapping) return;
    tapping = false;
    const vid = GlyphApp.video;
    vid.muted = wasMuted; vid.loop = true;
    $('tapBar').classList.add('hide');
    timed = finish(cues);
    if (timed.length) setRaw(toLRC(true));
    else rebuild();
    GlyphApp.status(timed.length ? `Timed ${timed.length} of ${cues.length} lines.${timed.length < cues.length ? ' Press Tap to sync again to continue from the next line.' : ''} Play it back and nudge lines with − and + if needed.` : 'Nothing was tapped.');
  }

  /* ---------- wiring ---------- */
  let lastOn = -2;
  function follow() {
    if (window.GlyphApp && GlyphApp.isVideo && timed.length && !tapping) {
      const k = cueAt(GlyphApp.video.currentTime - st.offset), i = k < 0 ? -1 : cues.indexOf(timed[k]);
      if (i !== lastOn) {
        const ol = $('cues');
        ol.querySelector('li.on')?.classList.remove('on');
        const li = ol.querySelector(`li[data-i="${i}"]`);
        if (li) { li.classList.add('on'); if (!GlyphApp.exporting) ol.scrollTop = li.offsetTop - ol.offsetTop - ol.clientHeight / 3; }
        lastOn = i;
      }
    }
    requestAnimationFrame(follow);
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('tx').value = st.raw;
    $('dmodes').innerHTML = [['line', 'Line'], ['word', 'Word by word'], ['karaoke', 'Karaoke']].map(([k, l]) => `<button class="chip" data-d="${k}">${l}</button>`).join('');
    const syncD = () => { document.querySelectorAll('#dmodes .chip').forEach(b => b.setAttribute('aria-pressed', b.dataset.d === st.dmode)); $('dHint').textContent = DHINT[st.dmode]; };
    syncD();
    $('dmodes').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { st.dmode = b.dataset.d; saveState(); syncD(); GlyphApp.redraw(); } };
    $('offset').value = st.offset; $('offsetO').textContent = `${(+st.offset).toFixed(2)} s`;
    $('offset').oninput = () => { st.offset = +$('offset').value; $('offsetO').textContent = `${st.offset.toFixed(2)} s`; saveState(); GlyphApp.redraw(); };
    $('sepSel').value = st.sep; $('bigSel').value = st.big; $('punctSel').value = st.punct;
    $('punctSel').onchange = () => { st.punct = $('punctSel').value; saveState(); GlyphApp.redraw(); };
    $('sepSel').onchange = () => { st.sep = $('sepSel').value; saveState(); GlyphApp.redraw(); };
    $('bigSel').onchange = () => { st.big = $('bigSel').value; saveState(); GlyphApp.redraw(); };
    $('tapUnitSel').value = st.tapUnit;
    $('tapUnitSel').onchange = () => { st.tapUnit = $('tapUnitSel').value; saveState(); };
    let deb = 0;
    $('tx').oninput = () => { clearTimeout(deb); deb = setTimeout(() => { st.raw = $('tx').value; saveState(); rebuild(); }, 350); };
    $('txFile').onchange = async e => { const f = e.target.files[0]; if (f) setRaw(await f.text()); e.target.value = ''; };
    $('txClear').onclick = () => setRaw('');
    $('cues').onclick = e => {
      const s = e.target.closest('[data-seek]'), n = e.target.closest('[data-n]');
      const v = GlyphApp.video;
      if (s) { const c = cues[+s.dataset.seek]; if (c.start !== null) { v.currentTime = Math.max(0, c.start + st.offset); GlyphApp.redraw(); } }
      if (n) {
        const c = cues[+n.dataset.n], d = +n.dataset.d;
        if (c.start === null) return;
        c.start = Math.max(0, c.start + d);
        for (const w of c.words) if (w.start !== null) w.start = Math.max(0, w.start + d);
        if (c.end !== null) c.end += d;
        timed = finish(cues);
        setRaw(format === 'SRT' || format === 'VTT' ? toSRT() : toLRC(true));
        v.currentTime = Math.max(0, c.start + st.offset - .3);
      }
    };
    $('srtBtn').onclick = () => { if (timed.length) GlyphApp.saveFile('lyrics.srt', new Blob([toSRT()], { type: 'text/plain' })); else GlyphApp.status('Time the lyrics first.'); };
    $('lrcBtn').onclick = () => { if (timed.length) GlyphApp.saveFile('lyrics.lrc', new Blob([toLRC(true)], { type: 'text/plain' })); else GlyphApp.status('Time the lyrics first.'); };
    $('tapStart').onclick = startTap;
    $('tapBtn').addEventListener('pointerdown', e => { e.preventDefault(); tap(); });
    $('tapBtn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); tap(); } });
    $('tapUndo').onclick = undoTap;
    $('tapStop').onclick = stopTap;
    document.addEventListener('keydown', e => { if (tapping && e.code === 'Space' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') { e.preventDefault(); tap(); } });
    rebuild();
    requestAnimationFrame(follow);
  });
  /* re-estimate word times once the video length is known (lines with no end use it) */
  document.addEventListener('loadedmetadata', () => rebuild(), true);
})();
