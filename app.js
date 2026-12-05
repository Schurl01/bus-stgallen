/* Bus St. Gallen – Live-Abfahrten
   Daten: https://transport.opendata.ch (offene Schweizer ÖV-Schnittstelle, kein Login) */
(() => {
  'use strict';

  const API = 'https://transport.opendata.ch/v1';
  const REFRESH_MS = 30000;
  const DEFAULT_FAVS = [
    { id: '8574471', name: 'St. Gallen, Marktplatz Bohl' },
    { id: '8574095', name: 'St. Gallen, Bahnhof' },
  ];

  const $ = (s) => document.querySelector(s);
  const el = {
    station: $('#stationName'), status: $('#status'), statusText: $('#statusText'),
    favBtn: $('#favBtn'), refreshBtn: $('#refreshBtn'), chips: $('#favChips'),
    lineFilter: $('#lineFilter'), viaChips: $('#viaChips'), viaMode: $('#viaMode'), list: $('#list'), favHead: $('#favHead'),
    sheet: $('#sheet'), backdrop: $('#backdrop'), search: $('#searchInput'),
    closeSheet: $('#closeSheet'), results: $('#results'), resultsHead: $('#resultsHead'), favList: $('#favList'),
  };

  const hasGsap = typeof window.gsap !== 'undefined';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = hasGsap && !reduceMotion;

  /* ---------- Speicher ---------- */
  const store = {
    get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let favs = store.get('bus-favs', DEFAULT_FAVS);
  let current = store.get('bus-current', favs[0] || DEFAULT_FAVS[0]);
  let departures = [];
  let lastUpdate = null;
  let loadError = false;
  let fetchCtrl = null;

  const filterKey = () => 'bus-filter-' + current.id;
  let filter = loadFilter();
  function loadFilter() { const f = store.get(filterKey(), {}); return { lines: f.lines || [], via: f.via || '', mode: f.mode || 'to' }; }
  // Eigene Ziele ("fährt über …"), gelten an allen Haltestellen
  let vias = store.get('bus-vias', [{ id: '8574095', name: 'St. Gallen, Bahnhof' }]);
  const saveVias = () => store.set('bus-vias', vias);
  function saveFilter() { store.set(filterKey(), filter); }

  /* ---------- Hilfsfunktionen ---------- */
  const short = (name) => (name || '').replace(/^St\. ?Gallen,\s*/, '');
  // "2026-12-05T12:43:00+0100" -> Safari braucht "+01:00"
  const parseTime = (s) => (s ? new Date(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : null);
  const fmt = (d) => d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function lineHue(line) {
    let h = 0;
    for (const ch of String(line)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    const n = parseInt(line, 10);
    return Number.isFinite(n) ? (n * 47 + 200) % 360 : h;
  }
  const isFav = (id) => favs.some((f) => f.id === id);
  const sortLines = (a, b) => {
    const na = parseInt(a, 10), nb = parseInt(b, 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a).localeCompare(String(b), 'de');
  };

  /* ---------- Daten laden ---------- */
  async function loadBoard({ silent = false } = {}) {
    if (fetchCtrl) fetchCtrl.abort();
    fetchCtrl = new AbortController();
    const stationId = current.id;
    el.refreshBtn.classList.add('spin');
    if (!silent && !departures.length) renderSkeleton();
    try {
      const res = await fetch(`${API}/stationboard?id=${encodeURIComponent(stationId)}&limit=40`, { signal: fetchCtrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (stationId !== current.id) return;
      departures = (data.stationboard || []).map((e) => {
        const planned = e.stop.departureTimestamp ? new Date(e.stop.departureTimestamp * 1000) : parseTime(e.stop.departure);
        const prog = e.stop.prognosis && e.stop.prognosis.departure ? parseTime(e.stop.prognosis.departure) : null;
        const expected = prog || planned;
        const delay = prog ? Math.round((prog - planned) / 60000) : (e.stop.delay || 0);
        return {
          key: `${e.category}${e.number}|${e.name}|${e.stop.departureTimestamp}`,
          line: e.number || e.category || '?',
          cat: e.category,
          to: e.to,
          planned, expected, delay,
          live: !!prog || e.stop.delay != null,
          platform: (e.stop.prognosis && e.stop.prognosis.platform) || e.stop.platform || '',
          // Alle Haltestellen, die der Bus danach noch anfährt
          stops: (e.passList || []).slice(1).filter((p) => p.station && p.station.id).map((p) => ({
            id: p.station.id, name: p.station.name,
            arr: parseTime((p.prognosis && p.prognosis.arrival) || p.arrival || p.departure),
          })),
        };
      }).filter((d) => d.planned);
      if (data.station && data.station.name && data.station.name !== current.name) {
        current = { id: current.id, name: data.station.name };
        store.set('bus-current', current);
        renderHeader();
      }
      lastUpdate = new Date();
      loadError = false;
      renderFilters();
      renderList();
    } catch (err) {
      if (err.name === 'AbortError') return;
      loadError = true;
      if (!departures.length) renderError();
    } finally {
      el.refreshBtn.classList.remove('spin');
      renderStatus();
    }
  }

  /* ---------- Kopfbereich ---------- */
  function renderHeader() {
    const name = short(current.name) || current.name;
    if (animate && el.station.textContent !== name && el.station.textContent !== '…') {
      gsap.fromTo(el.station, { y: 12, opacity: 0, filter: 'blur(6px)' }, { y: 0, opacity: 1, filter: 'blur(0px)', duration: .5, ease: 'power3.out' });
    }
    el.station.textContent = name;
    document.title = `${name} · Bus St. Gallen`;
    el.favBtn.classList.toggle('on', isFav(current.id));
    el.favBtn.setAttribute('aria-label', isFav(current.id) ? 'Aus Favoriten entfernen' : 'Als Favorit speichern');
  }

  function renderStatus() {
    el.status.classList.toggle('error', loadError);
    if (loadError) {
      el.statusText.textContent = lastUpdate ? `Offline · Stand ${fmt(lastUpdate)}` : 'Keine Verbindung – erneuter Versuch läuft';
      return;
    }
    if (!lastUpdate) { el.statusText.textContent = 'Lade …'; return; }
    const s = Math.round((Date.now() - lastUpdate) / 1000);
    el.statusText.textContent = s < 5 ? 'Live · gerade aktualisiert' : `Live · vor ${s < 60 ? s + ' s' : Math.round(s / 60) + ' Min.'} aktualisiert`;
  }

  /* ---------- Favoriten ---------- */
  function renderChips() {
    el.chips.innerHTML = '';
    const list = isFav(current.id) ? favs : [current, ...favs];
    for (const f of list) {
      const b = document.createElement('button');
      b.className = 'chip glass' + (f.id === current.id ? ' active' : '');
      b.textContent = short(f.name);
      b.addEventListener('click', () => selectStation(f));
      el.chips.appendChild(b);
    }
    const add = document.createElement('button');
    add.className = 'chip glass add';
    add.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>Suchen';
    add.addEventListener('click', openSheet);
    el.chips.appendChild(add);
    const active = el.chips.querySelector('.active');
    if (active) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  function toggleFav(station) {
    if (isFav(station.id)) favs = favs.filter((f) => f.id !== station.id);
    else favs = [...favs, { id: station.id, name: station.name }];
    store.set('bus-favs', favs);
    renderHeader();
    renderChips();
    renderFavList();
    if (animate && station.id === current.id) gsap.fromTo(el.favBtn, { scale: .7 }, { scale: 1, duration: .5, ease: 'back.out(3)' });
  }

  function selectStation(st) {
    if (st.id === current.id) return;
    current = { id: st.id, name: st.name };
    store.set('bus-current', current);
    filter = loadFilter();
    departures = [];
    lastUpdate = null;
    el.list.innerHTML = '';
    renderHeader();
    renderChips();
    renderFilters();
    renderStatus();
    loadBoard();
  }

  /* ---------- Filter ---------- */
  function renderFilters() {
    const lines = [...new Set(departures.map((d) => d.line))].sort(sortLines);
    // Gespeicherte Linien behalten, auch wenn sie gerade nicht fahren
    const allLines = [...new Set([...lines, ...filter.lines])].sort(sortLines);
    el.lineFilter.innerHTML = '';
    const all = document.createElement('button');
    all.className = 'line-chip all' + (filter.lines.length ? '' : ' on');
    all.textContent = 'Alle';
    all.addEventListener('click', () => { filter.lines = []; saveFilter(); renderFilters(); renderList(); });
    el.lineFilter.appendChild(all);
    for (const l of allLines) {
      const b = document.createElement('button');
      b.className = 'line-chip' + (filter.lines.includes(l) ? ' on' : '');
      b.style.setProperty('--h', lineHue(l));
      b.textContent = l;
      b.addEventListener('click', () => {
        filter.lines = filter.lines.includes(l) ? filter.lines.filter((x) => x !== l) : [...filter.lines, l];
        saveFilter(); renderFilters(); renderList();
      });
      el.lineFilter.appendChild(b);
    }

    renderVia();
  }

  /* ---------- Ziel-Filter: "fährt über …" ---------- */
  const sameStop = (a, b) => a.id === b.id || short(a.name).toLowerCase() === short(b.name).toLowerCase();
  const activeVia = () => (filter.via ? vias.find((v) => v.id === filter.via) : null);
  const viaStop = (d, v) => d.stops.find((s) => sameStop(s, v));

  function renderVia() {
    el.viaChips.innerHTML = '';
    const mk = (cls, html, onClick) => {
      const b = document.createElement('button');
      b.className = 'via-chip ' + cls;
      b.innerHTML = html;
      b.addEventListener('click', onClick);
      el.viaChips.appendChild(b);
      return b;
    };
    mk('all' + (filter.via ? '' : ' on'), 'Alle', () => setVia(''));
    const arrow = '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    for (const v of vias) {
      if (sameStop(v, current)) continue; // Ziel = aktuelle Haltestelle macht keinen Sinn
      const on = v.id === filter.via;
      const x = on ? '<span class="x" role="button" aria-label="Ziel löschen"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></span>' : '';
      const chip = mk(on ? 'on' : '', arrow + esc(short(v.name)) + x, (e) => {
        if (chip._longPressed) { chip._longPressed = false; return; }
        if (e.target.closest('.x')) { deleteVia(v, chip); return; }
        setVia(on ? '' : v.id);
      });
      // Lange drücken = löschen
      let timer = null;
      const cancel = () => clearTimeout(timer);
      chip.addEventListener('pointerdown', () => {
        timer = setTimeout(() => { chip._longPressed = true; deleteVia(v, chip, true); }, 550);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => chip.addEventListener(t, cancel));
      chip.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    mk('add', '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Ziel', () => openSheet('via'));

    const v = activeVia();
    el.viaMode.hidden = !v || sameStop(v, current);
    if (v) {
      const [to, not] = el.viaMode.querySelectorAll('button');
      to.textContent = `Über ${short(v.name)}`;
      not.textContent = `Nicht über ${short(v.name)}`;
      to.classList.toggle('on', filter.mode !== 'not');
      not.classList.toggle('on', filter.mode === 'not');
    }
    const on = el.viaChips.querySelector('.on');
    if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  function deleteVia(v, chip, ask) {
    if (ask && !confirm(`Ziel «${short(v.name)}» löschen?`)) return;
    const done = () => removeVia(v);
    if (animate && chip) gsap.to(chip, { scale: .6, opacity: 0, width: 0, paddingLeft: 0, paddingRight: 0, duration: .3, ease: 'power2.in', onComplete: done });
    else done();
  }

  function setVia(id) {
    filter.via = id;
    if (!id) filter.mode = 'to';
    saveFilter(); renderVia(); renderList();
  }
  el.viaMode.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || filter.mode === b.dataset.mode) return;
    filter.mode = b.dataset.mode;
    saveFilter(); renderVia(); renderList();
  });

  /* ---------- Liste ---------- */
  function visibleDepartures() {
    const now = Date.now();
    const v = activeVia();
    const useVia = v && !sameStop(v, current);
    return departures.filter((d) =>
      d.expected - now > -30000 &&
      (!filter.lines.length || filter.lines.includes(d.line)) &&
      (!useVia || (filter.mode === 'not' ? !viaStop(d, v) : !!viaStop(d, v))));
  }

  function renderSkeleton() {
    el.list.innerHTML = Array.from({ length: 5 }, () => '<li class="skeleton glass"></li>').join('');
    if (animate) gsap.fromTo('.skeleton', { opacity: .25 }, { opacity: .7, duration: .8, repeat: -1, yoyo: true, stagger: .1 });
  }

  function renderError() {
    el.list.innerHTML = `<li class="empty glass"><strong>Keine Verbindung</strong>Die Abfahrten konnten nicht geladen werden.<br><button id="retry">Nochmal versuchen</button></li>`;
    $('#retry').addEventListener('click', () => loadBoard());
  }

  function delayTag(d) {
    if (!d.live) return '<span class="tag plan">Fahrplan</span>';
    if (d.delay >= 5) return `<span class="tag very-late">+${d.delay}′</span>`;
    if (d.delay >= 1) return `<span class="tag late">+${d.delay}′</span>`;
    if (d.delay <= -1) return `<span class="tag early">${d.delay}′ früh</span>`;
    return '<span class="tag ok">pünktlich</span>';
  }

  function itemHTML(d) {
    const line = esc(d.line);
    const times = d.delay !== 0 && d.live
      ? `<s>${fmt(d.planned)}</s><span class="exp">${fmt(d.expected)}</span>`
      : `<span class="exp">${fmt(d.expected)}</span>`;
    const plat = d.platform ? `<span class="plat">Kante ${esc(d.platform)}</span>` : '';
    let via = '';
    const v = activeVia();
    if (v && filter.mode !== 'not' && !sameStop(v, current)) {
      const s = viaStop(d, v);
      if (s && s.arr) {
        const mins = Math.max(1, Math.round((s.arr - d.expected) / 60000));
        via = `<div class="via-info">an ${esc(short(s.name))} ${fmt(s.arr)} <span>· ${mins} Min.</span></div>`;
      }
    }
    return `<div class="badge${String(d.line).length > 2 ? ' long' : ''}" style="--h:${lineHue(d.line)}">${line}</div>
      <div class="mid"><div class="dest">${esc(short(d.to))}</div><div class="meta">${times}<span class="delay-slot">${delayTag(d)}</span>${plat}</div>${via}</div>
      <div class="count"><span class="big"></span><span class="unit"></span></div>`;
  }

  function renderList() {
    const items = visibleDepartures();
    el.list.querySelectorAll('.skeleton, .empty').forEach((n) => { if (hasGsap) gsap.killTweensOf(n); n.remove(); });

    if (!items.length) {
      el.list.querySelectorAll('.dep').forEach((n) => n.remove());
      const filtered = filter.lines.length || filter.via;
      el.list.innerHTML = filtered
        ? '<li class="empty glass"><strong>Keine Abfahrten</strong>Für diesen Filter fährt gerade nichts.<br><button id="resetF">Filter zurücksetzen</button></li>'
        : '<li class="empty glass"><strong>Keine Abfahrten</strong>An dieser Haltestelle fährt in nächster Zeit nichts.</li>';
      const r = $('#resetF');
      if (r) r.addEventListener('click', () => { filter = { lines: [], via: '', mode: 'to' }; saveFilter(); renderFilters(); renderList(); });
      return;
    }

    const viaSig = `${filter.via}|${filter.mode}|${lastUpdate ? lastUpdate.getTime() : 0}`;
    const existing = new Map([...el.list.querySelectorAll('.dep')].map((n) => [n.dataset.key, n]));
    const keep = new Set(items.map((d) => d.key));
    const fresh = [];

    // Entfernte Einträge ausblenden
    existing.forEach((node, key) => {
      if (keep.has(key)) return;
      existing.delete(key);
      if (animate) gsap.to(node, { opacity: 0, x: -30, height: 0, paddingTop: 0, paddingBottom: 0, marginTop: -10, duration: .4, ease: 'power2.in', onComplete: () => node.remove() });
      else node.remove();
    });

    items.forEach((d, i) => {
      let node = existing.get(d.key);
      if (!node) {
        node = document.createElement('li');
        node.className = 'dep glass';
        node.dataset.key = d.key;
        node.innerHTML = itemHTML(d);
        fresh.push(node);
      } else if (node.dataset.delay !== String(d.delay) || node.dataset.live !== String(d.live)) {
        // Verspätung hat sich geändert -> neu zeichnen und aufleuchten lassen
        node.innerHTML = itemHTML(d);
        if (animate) gsap.fromTo(node.querySelector('.tag'), { scale: 1.5, filter: 'brightness(1.6)' }, { scale: 1, filter: 'brightness(1)', duration: .7, ease: 'elastic.out(1, .5)' });
      } else if (node.dataset.via !== viaSig) {
        node.innerHTML = itemHTML(d);
      }
      node.dataset.delay = d.delay;
      node.dataset.live = d.live;
      node.dataset.via = viaSig;
      node._dep = d;
      const at = el.list.children[i];
      if (at !== node) el.list.insertBefore(node, at || null);
    });

    tick();
    if (animate && fresh.length) {
      gsap.from(fresh, { opacity: 0, y: 24, scale: .97, duration: .6, ease: 'power3.out', stagger: .045, clearProps: 'transform,opacity' });
    }
  }

  /* ---------- Live-Countdown (jede Sekunde) ---------- */
  const streaked = new Set();
  function tick() {
    const now = Date.now();
    el.list.querySelectorAll('.dep').forEach((node) => {
      const d = node._dep;
      if (!d) return;
      const diff = d.expected - now;
      const c = node.querySelector('.count');
      const big = c.querySelector('.big');
      const unit = c.querySelector('.unit');
      let b, u, cls = '';
      if (diff <= 30000) {
        b = 'jetzt'; u = diff < -15000 ? 'weg' : ''; cls = 'now';
        if (!streaked.has(d.key) && diff > -15000) { streaked.add(d.key); if (window.Scene) Scene.departure(lineHue(d.line)); }
      }
      else if (diff < 120000) {
        const s = Math.floor(diff / 1000);
        b = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; u = 'Min.'; cls = 'soon';
      } else if (diff < 60 * 60000) { b = String(Math.floor(diff / 60000)); u = 'Min.'; cls = d.delay >= 3 ? 'delayed' : ''; }
      else { b = fmt(d.expected); u = ''; }
      if (big.textContent !== b) big.textContent = b;
      if (unit.textContent !== u) unit.textContent = u;
      const want = 'count' + (cls ? ' ' + cls : '');
      if (c.className !== want) c.className = want;
      node.classList.toggle('gone', diff < -15000);
    });
    renderStatus();
  }

  /* ---------- Such-Sheet ---------- */
  const themeSheet = $('#themeSheet');
  let openSheetEl = null;
  function showSheet(s) {
    if (openSheetEl && openSheetEl !== s) hideSheet();
    openSheetEl = s;
    el.backdrop.classList.add('open');
    s.style.visibility = 'visible';
    if (animate) {
      gsap.to(el.backdrop, { opacity: 1, duration: .3 });
      gsap.fromTo(s, { y: '110%' }, { y: '0%', duration: .55, ease: 'expo.out' });
    } else {
      el.backdrop.style.opacity = 1;
      s.style.transform = 'translateY(0)';
    }
  }
  function hideSheet() {
    const s = openSheetEl;
    if (!s) return;
    openSheetEl = null;
    el.search.blur();
    el.backdrop.classList.remove('open');
    const done = () => {
      s.style.visibility = 'hidden';
      if (s === el.sheet) { el.search.value = ''; el.results.innerHTML = ''; el.resultsHead.hidden = true; }
    };
    if (animate) {
      gsap.to(el.backdrop, { opacity: 0, duration: .25 });
      gsap.to(s, { y: '110%', duration: .4, ease: 'power3.in', onComplete: done });
    } else {
      el.backdrop.style.opacity = 0;
      s.style.transform = 'translateY(110%)';
      done();
    }
  }
  let sheetMode = 'station';
  function openSheet(mode) {
    sheetMode = mode === 'via' ? 'via' : 'station';
    const via = sheetMode === 'via';
    el.search.placeholder = via ? 'Ziel suchen, z. B. Lerchenfeld' : 'Haltestelle suchen';
    el.favHead.textContent = via ? 'Deine Ziele' : 'Favoriten';
    el.search.value = '';
    renderFavList();
    if (via) showSuggestions();
    else { el.results.innerHTML = ''; el.resultsHead.hidden = true; }
    showSheet(el.sheet);
    if (!via) setTimeout(() => el.search.focus(), animate ? 250 : 0);
  }
  const closeSheet = hideSheet;
  el.backdrop.addEventListener('click', hideSheet);
  el.closeSheet.addEventListener('click', hideSheet);
  $('#closeTheme').addEventListener('click', hideSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideSheet(); });

  // Sheets nach unten wischen zum Schliessen
  [[el.sheet, '.search'], [themeSheet, '.sheet-title']].forEach(([s, handleSel]) => {
    let startY = null, dy = 0;
    [s.querySelector('.grabber'), s.querySelector(handleSel)].forEach((a) =>
      a.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; dy = 0; }, { passive: true }));
    s.addEventListener('touchmove', (e) => {
      if (startY == null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      s.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    s.addEventListener('touchend', () => {
      if (startY == null) return;
      startY = null;
      if (dy > 110) hideSheet();
      else if (animate) gsap.to(s, { y: 0, duration: .3, ease: 'power3.out' });
      else s.style.transform = 'translateY(0)';
    });
  });

  /* ---------- Hintergründe & Jahreszeiten ---------- */
  const THEMES = [
    { id: 'winter', name: 'Winter', ico: '❄️', fx: 'snow',
      light: { base: '#e6eef9', blobs: ['#9fcbff', '#d6dcff', '#bff0ff', '#e4d6ff'] },
      dark: { base: '#0a1224', blobs: ['#1d4ed8', '#3b2a8a', '#0e6e8a', '#24306b'] } },
    { id: 'spring', name: 'Frühling', ico: '🌸', fx: 'petals',
      light: { base: '#f3f6ec', blobs: ['#ffc0d8', '#c4efb0', '#fff0a0', '#d9caff'] },
      dark: { base: '#10170f', blobs: ['#8a2f5e', '#2f7a3a', '#7a6a1a', '#4a3a8a'] } },
    { id: 'summer', name: 'Sommer', ico: '☀️', fx: 'glow',
      light: { base: '#eaf6fb', blobs: ['#78d2ff', '#ffe070', '#88eecc', '#ffb088'] },
      dark: { base: '#08141c', blobs: ['#0b6fa8', '#a8780a', '#0b8a6e', '#a84a1a'] } },
    { id: 'autumn', name: 'Herbst', ico: '🍂', fx: 'leaves',
      light: { base: '#f7eee3', blobs: ['#ffb066', '#ff8f78', '#ffd98a', '#e0aa80'] },
      dark: { base: '#160f0a', blobs: ['#a8501a', '#8a2a1f', '#8a6a10', '#5a3a20'] } },
    { id: 'aurora', name: 'Aurora', ico: '✨', fx: null,
      light: { base: '#dfe9f5', blobs: ['#8ec5ff', '#ffb3d1', '#b8f2d8', '#ffd9a0'] },
      dark: { base: '#0b0f1e', blobs: ['#2b4dff', '#b0267a', '#0f8f7a', '#6a2bd9'] } },
    { id: 'dusk', name: 'Abendrot', ico: '🌆', fx: null,
      light: { base: '#f3e9f3', blobs: ['#ff9ec4', '#a98cff', '#ffc68a', '#82b8ff'] },
      dark: { base: '#140c1c', blobs: ['#a3246a', '#4a2bb0', '#a85a12', '#1f4aa8'] } },
    { id: 'mint', name: 'Minze', ico: '🌿', fx: null,
      light: { base: '#eaf5f1', blobs: ['#9ee8d0', '#c8f0a8', '#a8dcff', '#e2f7c8'] },
      dark: { base: '#08140f', blobs: ['#0f7a5a', '#3a7a1a', '#0e5a8a', '#2a5a3a'] } },
    { id: 'mono', name: 'Nebel', ico: '☁️', fx: null,
      light: { base: '#eceff3', blobs: ['#d4dbe6', '#e6e2ee', '#d8e6e6', '#f0ece4'] },
      dark: { base: '#0e1014', blobs: ['#2a3040', '#33303f', '#25363a', '#3a3630'] } },
  ];
  const seasonId = (d = new Date()) => { const m = d.getMonth(); return m === 11 || m <= 1 ? 'winter' : m <= 4 ? 'spring' : m <= 7 ? 'summer' : 'autumn'; };
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  let themeChoice = store.get('bus-theme', 'auto');
  const themeById = (id) => THEMES.find((t) => t.id === (id === 'auto' ? seasonId() : id)) || THEMES[0];
  const palette = (t) => (darkMQ.matches ? t.dark : t.light);

  function applyTheme(fade) {
    const t = themeById(themeChoice);
    const set = () => {
      const p = palette(t), r = document.documentElement.style;
      r.setProperty('--bg-base', p.base);
      p.blobs.forEach((c, i) => r.setProperty('--blob' + (i + 1), c));
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
        m.content = (m.media.includes('dark') ? t.dark : t.light).base;
      });
      if (window.Scene) Scene.setTheme(t.id, t.fx);
    };
    if (fade && animate) gsap.to('.bg', { opacity: 0, duration: .3, onComplete: () => { set(); gsap.to('.bg', { opacity: 1, duration: .7 }); } });
    else set();
  }
  darkMQ.addEventListener('change', () => { applyTheme(false); renderThemes(); });

  function swatchBg(t) {
    const p = palette(t), b = p.blobs;
    return `radial-gradient(circle at 15% 15%, ${b[0]} 0, transparent 60%), radial-gradient(circle at 90% 30%, ${b[1]} 0, transparent 60%),
      radial-gradient(circle at 20% 90%, ${b[2]} 0, transparent 60%), radial-gradient(circle at 85% 85%, ${b[3]} 0, transparent 60%), ${p.base}`;
  }
  function renderThemes() {
    const grid = $('#themeGrid');
    grid.innerHTML = '';
    const season = themeById('auto');
    const opts = [{ id: 'auto', name: 'Jahreszeit', sub: season.name, ico: season.ico, t: season }, ...THEMES.map((t) => ({ ...t, t }))];
    for (const o of opts) {
      const b = document.createElement('button');
      b.className = 'theme-opt' + (o.id === themeChoice ? ' on' : '');
      b.innerHTML = `<span class="sw" style="background:${swatchBg(o.t)}">${o.id === 'auto' ? '<span class="auto">Auto</span>' : ''}<span class="ico">${o.ico}</span></span>
        <span>${o.name}${o.sub ? `<small>jetzt: ${o.sub}</small>` : ''}</span>`;
      b.addEventListener('click', () => {
        if (themeChoice === o.id) return;
        themeChoice = o.id;
        store.set('bus-theme', themeChoice);
        applyTheme(true);
        grid.querySelectorAll('.theme-opt').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        if (animate) gsap.fromTo(b.querySelector('.sw'), { scale: .9 }, { scale: 1, duration: .5, ease: 'back.out(3)' });
      });
      grid.appendChild(b);
    }
  }
  $('#themeBtn').addEventListener('click', () => {
    renderThemes();
    if (window.Scene) Scene.renderSettings($('#fxSettings'));
    showSheet(themeSheet);
  });

  const ICONS = {
    bus: '<svg viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="15" rx="3"/><path d="M5 11h14M8 18.5V21M16 18.5V21"/><circle cx="8.5" cy="15" r=".6"/><circle cx="15.5" cy="15" r=".6"/></svg>',
    train: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="14" rx="4"/><path d="M6 10h12M8 21l2-4M16 21l-2-4"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 12h7"/></svg>',
  };

  ICONS.plus = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>';
  const isVia = (id) => vias.some((v) => v.id === id);

  // kind: 'saved' (Liste unten, mit Entfernen) oder 'found' (Suchergebnis/Vorschlag)
  function resultRow(st, kind) {
    const via = sheetMode === 'via';
    const li = document.createElement('li');
    li.className = 'result';
    const sub = st.name.includes(',') ? st.name.split(',')[0] : '';
    const nm = st.name.includes(',') ? st.name.split(',').slice(1).join(',').trim() : st.name;
    let actCls = '', actIco = ICONS.star, actLabel = 'Favorit';
    if (kind === 'saved') { actCls = ' del'; actIco = ICONS.del; actLabel = via ? 'Ziel entfernen' : 'Favorit entfernen'; }
    else if (via) { actIco = ICONS.plus; actLabel = 'Als Ziel wählen'; }
    else if (isFav(st.id)) actCls = ' on';
    li.innerHTML = `<span class="r-ico">${st.icon === 'train' ? ICONS.train : ICONS.bus}</span>
      <button class="r-name">${esc(nm)}${sub ? `<small>${esc(sub)}</small>` : ''}</button>
      <button class="r-act${actCls}" aria-label="${actLabel}">${actIco}</button>`;
    li.querySelector('.r-name').addEventListener('click', () => {
      if (via) pickVia(st);
      else { selectStation(st); closeSheet(); }
    });
    li.querySelector('.r-act').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (via) { kind === 'saved' ? removeVia(st) : pickVia(st); return; }
      toggleFav(st);
      if (kind !== 'saved') {
        btn.classList.toggle('on', isFav(st.id));
        if (animate) gsap.fromTo(btn, { scale: .6, rotate: -30 }, { scale: 1, rotate: 0, duration: .5, ease: 'back.out(3)' });
      }
    });
    return li;
  }

  function pickVia(st) {
    if (!isVia(st.id)) { vias = [...vias, { id: st.id, name: st.name }]; saveVias(); }
    filter.via = st.id;
    filter.mode = 'to';
    saveFilter();
    hideSheet();
    renderVia();
    renderList();
  }
  function removeVia(st) {
    vias = vias.filter((v) => v.id !== st.id);
    saveVias();
    if (filter.via === st.id) { filter.via = ''; filter.mode = 'to'; saveFilter(); renderList(); }
    renderVia();
    renderFavList();
  }

  // Vorschläge: Haltestellen, die die Busse von hier aus anfahren
  function showSuggestions() {
    const count = new Map();
    for (const d of departures) {
      if (filter.lines.length && !filter.lines.includes(d.line)) continue;
      for (const s of d.stops) {
        if (sameStop(s, current) || isVia(s.id)) continue;
        const c = count.get(s.id) || { id: s.id, name: s.name, n: 0 };
        c.n++;
        count.set(s.id, c);
      }
    }
    const list = [...count.values()].sort((a, b) => b.n - a.n || short(a.name).localeCompare(short(b.name), 'de')).slice(0, 14);
    el.results.innerHTML = '';
    el.resultsHead.textContent = 'Haltestellen auf deinen Linien';
    el.resultsHead.hidden = !list.length;
    list.forEach((s) => el.results.appendChild(resultRow(s, 'found')));
  }

  function renderFavList() {
    el.favList.innerHTML = '';
    const via = sheetMode === 'via';
    const list = via ? vias : favs;
    if (!list.length) {
      el.favList.innerHTML = `<li class="r-empty">${via ? 'Noch keine Ziele – wähle oben eine Haltestelle.' : 'Noch keine Favoriten – tippe auf den Stern.'}</li>`;
      return;
    }
    list.forEach((f) => el.favList.appendChild(resultRow(f, 'saved')));
  }

  let searchTimer = null, searchCtrl = null;
  el.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = el.search.value.trim();
    if (q.length < 2) {
      if (sheetMode === 'via') showSuggestions();
      else { el.results.innerHTML = ''; el.resultsHead.hidden = true; }
      return;
    }
    searchTimer = setTimeout(() => search(q), 250);
  });
  el.search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); search(el.search.value.trim()); } });

  async function search(q) {
    if (!q) return;
    if (searchCtrl) searchCtrl.abort();
    searchCtrl = new AbortController();
    // Ohne Ortsangabe zuerst in St. Gallen suchen
    const queries = /,|^st\.? ?gallen/i.test(q) ? [q] : ['St. Gallen ' + q, q];
    try {
      const all = [];
      for (const query of queries) {
        const res = await fetch(`${API}/locations?query=${encodeURIComponent(query)}&type=station`, { signal: searchCtrl.signal });
        const data = await res.json();
        for (const s of data.stations || []) if (s.id && !all.some((a) => a.id === s.id)) all.push({ id: s.id, name: s.name, icon: s.icon });
      }
      el.resultsHead.textContent = 'Ergebnisse';
      el.resultsHead.hidden = false;
      el.results.innerHTML = '';
      if (!all.length) { el.results.innerHTML = '<li class="r-empty">Keine Haltestelle gefunden.</li>'; return; }
      all.slice(0, 12).forEach((s) => el.results.appendChild(resultRow(s, 'search')));
      if (animate) gsap.from(el.results.children, { opacity: 0, y: 10, duration: .35, stagger: .03, ease: 'power2.out', clearProps: 'all' });
    } catch (err) {
      if (err.name === 'AbortError') return;
      el.resultsHead.hidden = false;
      el.results.innerHTML = '<li class="r-empty">Suche fehlgeschlagen – keine Verbindung?</li>';
    }
  }

  /* ---------- Knöpfe ---------- */
  el.favBtn.addEventListener('click', () => toggleFav(current));
  el.refreshBtn.addEventListener('click', () => loadBoard());

  /* ---------- Hintergrund-Animation ---------- */
  if (animate) {
    document.querySelectorAll('.blob').forEach((b, i) => {
      const drift = () => gsap.to(b, {
        x: gsap.utils.random(-18, 18) + 'vmax', y: gsap.utils.random(-18, 18) + 'vmax',
        scale: gsap.utils.random(.85, 1.2), duration: gsap.utils.random(9, 15), ease: 'sine.inOut',
        onComplete: drift,
      });
      gsap.delayedCall(i * .4, drift);
    });
    gsap.from('.top, .chips, .filters', { opacity: 0, y: 16, duration: .7, ease: 'power3.out', stagger: .08 });
  }

  /* ---------- Start ---------- */
  applyTheme(false);
  renderHeader();
  renderChips();
  renderFilters();
  loadBoard();
  setInterval(tick, 1000);
  setInterval(() => { if (!document.hidden) loadBoard({ silent: true }); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (!lastUpdate || Date.now() - lastUpdate > 10000)) loadBoard({ silent: true });
  });
  window.addEventListener('online', () => loadBoard({ silent: true }));
})();
