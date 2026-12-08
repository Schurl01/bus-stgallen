/* Bus St. Gallen – Live-Abfahrten
   Daten: https://transport.opendata.ch (offene Schweizer ÖV-Schnittstelle, kein Login)
   Aufbau: "Meine Fahrten" (Startseite) · "Haltestelle" (Abfahrtstafel) · "Aussehen" (Hintergrund) */
(() => {
  'use strict';

  const API = 'https://transport.opendata.ch/v1';
  const REFRESH_MS = 30000;
  const LERCHENFELD = { id: '8589596', name: 'St. Gallen, Lerchenfeld', lat: 47.415154, lon: 9.341895 };
  const BAHNHOF = { id: '8574095', name: 'St. Gallen, Bahnhof', lat: 47.423493, lon: 9.370488 };
  const DEFAULT_FAVS = [
    { id: '8574471', name: 'St. Gallen, Marktplatz Bohl' },
    { id: BAHNHOF.id, name: BAHNHOF.name },
  ];
  const DEFAULT_TRIPS = [{ from: LERCHENFELD, to: BAHNHOF }, { from: BAHNHOF, to: LERCHENFELD }];
  // Nur die Felder laden, die die App braucht (macht die Antwort ca. 7x kleiner)
  const FIELDS = ['station/id', 'station/name', 'station/coordinate', 'stationboard/category', 'stationboard/number', 'stationboard/name',
    'stationboard/to', 'stationboard/stop/departure', 'stationboard/stop/departureTimestamp', 'stationboard/stop/delay',
    'stationboard/stop/platform', 'stationboard/stop/prognosis', 'stationboard/passList/station/id', 'stationboard/passList/station/name',
    'stationboard/passList/arrival', 'stationboard/passList/prognosis/arrival'].map((f) => 'fields[]=' + f).join('&');

  const $ = (s) => document.querySelector(s);
  const el = {
    viewTrips: $('#viewTrips'), viewStation: $('#viewStation'), tabs: document.querySelectorAll('.tab'),
    greet: $('#greet'), greetSub: $('#greetSub'), tripList: $('#tripList'), addTrip: $('#addTrip'), editTrips: $('#editTrips'), gpsHint: $('#gpsHint'),
    station: $('#stationName'), status: $('#status'), statusText: $('#statusText'),
    favBtn: $('#favBtn'), filterBtn: $('#filterBtn'), filterCount: $('#filterCount'), filters: $('#filters'), activeFilters: $('#activeFilters'),
    chips: $('#favChips'), lineFilter: $('#lineFilter'), viaChips: $('#viaChips'), viaMode: $('#viaMode'), list: $('#list'),
    sheet: $('#sheet'), backdrop: $('#backdrop'), search: $('#searchInput'), sheetStep: $('#sheetStep'), sheetExtra: $('#sheetExtra'),
    closeSheet: $('#closeSheet'), results: $('#results'), resultsHead: $('#resultsHead'), favHead: $('#favHead'), favList: $('#favList'),
  };

  const hasGsap = typeof window.gsap !== 'undefined';
  const animate = hasGsap && !matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Speicher ---------- */
  const store = {
    get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let favs = store.get('bus-favs', DEFAULT_FAVS);
  let current = store.get('bus-current', favs[0] || DEFAULT_FAVS[0]);
  let trips = store.get('bus-trips', DEFAULT_TRIPS);
  let vias = store.get('bus-vias', [{ id: BAHNHOF.id, name: BAHNHOF.name }]); // eigene Ziele ("fährt über …")
  let view = 'trips';
  let departures = [];
  let lastUpdate = null;
  let loadError = false;

  const saveTrips = () => store.set('bus-trips', trips);
  const saveVias = () => store.set('bus-vias', vias);
  const filterKey = (id) => 'bus-filter-' + (id || current.id);
  function loadFilter() { const f = store.get(filterKey(), {}); return { lines: f.lines || [], via: f.via || '', mode: f.mode || 'to' }; }
  function saveFilter() { store.set(filterKey(), filter); }
  let filter = loadFilter();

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
  const sortLines = (a, b) => {
    const na = parseInt(a, 10), nb = parseInt(b, 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a).localeCompare(String(b), 'de');
  };
  const isFav = (id) => favs.some((f) => f.id === id);
  const isVia = (id) => vias.some((v) => v.id === id);
  const sameStop = (a, b) => a.id === b.id || short(a.name).toLowerCase() === short(b.name).toLowerCase();
  const viaStop = (d, v) => d.stops.find((s) => sameStop(s, v));
  const badgeHTML = (line, cls = '') => `<div class="badge${String(line).length > 2 ? ' long' : ''}${cls}" style="--h:${lineHue(line)}">${esc(line)}</div>`;

  // Countdown-Text für eine Abfahrt
  function countdown(d, now) {
    const diff = d.expected - now;
    if (diff <= 30000) return { big: 'jetzt', unit: diff < -15000 ? 'weg' : '', cls: 'now', diff };
    if (diff < 120000) { const s = Math.floor(diff / 1000); return { big: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, unit: 'Min.', cls: 'soon', diff }; }
    if (diff < 3600000) return { big: String(Math.floor(diff / 60000)), unit: 'Min.', cls: d.delay >= 3 ? 'delayed' : '', diff };
    return { big: fmt(d.expected), unit: '', cls: 'far', diff };
  }
  function delayTag(d, always) {
    if (!d.live) return always ? '<span class="tag plan">Fahrplan</span>' : '';
    if (d.delay >= 5) return `<span class="tag very-late">+${d.delay}′</span>`;
    if (d.delay >= 1) return `<span class="tag late">+${d.delay}′</span>`;
    if (d.delay <= -1) return `<span class="tag early">${d.delay}′ früh</span>`;
    return always ? '<span class="tag ok">pünktlich</span>' : '';
  }

  let toastT;
  function toast(msg) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast glass'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 3200);
  }

  /* ---------- Daten laden (mit kurzem Zwischenspeicher pro Haltestelle) ---------- */
  const boards = new Map(); // id -> { deps, ts, station, promise, error }
  function getBoard(id, maxAge = 20000) {
    const b = boards.get(id) || {};
    if (b.deps && Date.now() - b.ts < maxAge) return Promise.resolve(b);
    if (b.promise) return b.promise;
    b.promise = fetch(`${API}/stationboard?id=${encodeURIComponent(id)}&limit=80&${FIELDS}`)
      .then((res) => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then((data) => {
        b.deps = (data.stationboard || []).map((e) => {
          const planned = e.stop.departureTimestamp ? new Date(e.stop.departureTimestamp * 1000) : parseTime(e.stop.departure);
          const prog = e.stop.prognosis && e.stop.prognosis.departure ? parseTime(e.stop.prognosis.departure) : null;
          return {
            key: `${e.category}${e.number}|${e.name}|${e.stop.departureTimestamp}`,
            line: e.number || e.category || '?',
            to: e.to,
            planned, expected: prog || planned,
            delay: prog ? Math.round((prog - planned) / 60000) : (e.stop.delay || 0),
            live: !!prog || e.stop.delay != null,
            platform: (e.stop.prognosis && e.stop.prognosis.platform) || e.stop.platform || '',
            // Alle Haltestellen, die der Bus danach noch anfährt
            stops: (e.passList || []).slice(1).filter((p) => p.station && p.station.id).map((p) => ({
              id: p.station.id, name: p.station.name,
              arr: parseTime((p.prognosis && p.prognosis.arrival) || p.arrival),
            })),
          };
        }).filter((d) => d.planned);
        b.ts = Date.now();
        b.error = false;
        if (data.station) {
          const c = data.station.coordinate || {};
          b.station = { id, name: data.station.name, lat: c.x, lon: c.y };
        }
        return b;
      })
      .catch((err) => { b.error = true; throw err; })
      .finally(() => { b.promise = null; });
    boards.set(id, b);
    return b.promise;
  }

  /* ======================================================================
     Ansichten & Leiste unten
     ====================================================================== */
  function switchView(name, { instant } = {}) {
    view = name;
    el.viewTrips.hidden = name !== 'trips';
    el.viewStation.hidden = name !== 'station';
    el.tabs.forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
    window.scrollTo(0, 0);
    const v = name === 'trips' ? el.viewTrips : el.viewStation;
    if (animate && !instant) gsap.fromTo(v, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: .4, ease: 'power3.out', clearProps: 'transform,opacity' });
    if (name === 'trips') { renderTrips(); refreshTrips(); if (gpsOn) locate(); }
    else { renderHeader(); renderChips(); renderFilters(); renderStatus(); loadStation(); }
  }
  el.tabs.forEach((t) => t.addEventListener('click', () => {
    if (t.dataset.tab === 'theme') { renderThemes(); if (window.Scene) Scene.renderSettings($('#fxSettings')); showSheet(themeSheet); return; }
    if (t.dataset.tab !== view) switchView(t.dataset.tab);
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  /* ======================================================================
     Begrüssung mit Wetter
     ====================================================================== */
  function updateGreeting() {
    const h = (parseInt(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hour12: false }).format(new Date()), 10) || 0) % 24;
    el.greet.textContent = h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 17 ? 'Guten Tag' : h < 22 ? 'Guten Abend' : 'Gute Nacht';
    const w = window.Scene && Scene.getWeather();
    el.greetSub.textContent = w ? `${w.temp}° · ${w.text} in St. Gallen`
      : new Date().toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Zurich' });
  }

  /* ======================================================================
     Standort (GPS)
     ====================================================================== */
  let gpsOn = store.get('bus-gps', false);
  let pos = null;
  const hasGeo = 'geolocation' in navigator;
  function locate(userInitiated) {
    return new Promise((resolve) => {
      if (!hasGeo) { if (userInitiated) toast('Dieses Gerät gibt keinen Standort frei.'); resolve(null); return; }
      navigator.geolocation.getCurrentPosition((p) => {
        pos = { lat: p.coords.latitude, lon: p.coords.longitude };
        gpsOn = true; store.set('bus-gps', true);
        if (view === 'trips') renderTrips();
        resolve(pos);
      }, (err) => {
        if (err.code === 1) { gpsOn = false; store.set('bus-gps', false); }
        if (userInitiated) toast(err.code === 1 ? 'Standort ist nicht erlaubt. Du kannst ihn in den iPhone-Einstellungen für Safari freigeben.' : 'Standort gerade nicht verfügbar.');
        updateGpsHint();
        resolve(null);
      }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
    });
  }
  function distance(a, b) { // Meter
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }
  const distText = (m) => (m == null ? '' : m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
  async function nearbyStations() {
    const p = await locate(true);
    if (!p) return null;
    const res = await fetch(`${API}/locations?x=${p.lat.toFixed(5)}&y=${p.lon.toFixed(5)}&type=station`);
    const data = await res.json();
    return (data.stations || []).filter((s) => s.id).slice(0, 10).map((s) => ({
      id: s.id, name: s.name, icon: s.icon, distance: s.distance,
      lat: s.coordinate && s.coordinate.x, lon: s.coordinate && s.coordinate.y,
    }));
  }
  function updateGpsHint() { el.gpsHint.hidden = gpsOn || !hasGeo || trips.length < 2; }
  el.gpsHint.addEventListener('click', async () => { if (await locate(true)) { updateGpsHint(); toast('Standort ist an – die nächste Fahrt steht zuoberst.'); } });

  /* ======================================================================
     Meine Fahrten
     ====================================================================== */
  const tripId = (t) => `${t.from.id}>${t.to.id}`;
  let editing = false;
  // Gezeichneter Doppelgelenk-Trolleybus nach Joels Referenzbild (weiss, dunkles Fensterband, rotes Band, Stromabnehmer)
  const BUS_SVG = '<svg viewBox="0 0 88 26">'
    + '<g stroke="#9a9ca3" stroke-width=".7" stroke-linecap="round"><path d="M16.500 5.600L8 1M19.500 5.600L11 1M7.200 1h1.600M10.200 1h1.600"/></g>'
    + '<g fill="#e9ebef" stroke="#c3c8d2" stroke-width=".3"><rect x="14.500" y="5.200" width="6" height="1.200" rx=".4"/><rect x="28" y="5" width="8" height="1.400" rx=".6"/><rect x="45" y="5" width="10" height="1.400" rx=".6"/><rect x="54" y="4.300" width="14" height="2.100" rx=".9"/></g>'
    + '<path d="M3.500 6.300H80q5.200 0 6 5l1 7.700q.2 2-1.800 2H1V8.800q0-2.500 2.500-2.500z" fill="#fff" stroke="#b9c2d4" stroke-width=".5"/>'
    + '<rect x="1.250" y="9.300" width="78" height="6.300" fill="#23262e"/>'
    + '<rect x="1.250" y="15.600" width="78" height="1.700" fill="#e1251b"/>'
    + '<g fill="#3a3f4b"><rect x="7.800" y="9.300" width="5.300" height="11.200"/><rect x="33.200" y="9.300" width="4.800" height="11.200"/><rect x="53.700" y="9.300" width="5" height="11.200"/><rect x="71" y="9.300" width="5.500" height="11.200"/></g>'
    + '<path d="M10.450 9.300v11.200M35.600 9.300v11.200M56.200 9.300v11.200M73.750 9.300v11.200M4.500 9.300v6.300M28.500 9.300v6.300M48 9.300v6.300M64.500 9.300v6.300" stroke="#23262e" stroke-width=".45"/>'
    + '<g fill="#8e9096"><rect x="20.500" y="6.300" width="4.500" height="14.700"/><rect x="38.500" y="6.300" width="4.500" height="14.700"/></g>'
    + '<path d="M21.600 6.300v14.700M22.750 6.300v14.700M23.900 6.300v14.700M39.600 6.300v14.700M40.750 6.300v14.700M41.900 6.300v14.700" stroke="#b4b6bb" stroke-width=".4"/>'
    + '<path d="M79 7.300h3.200q3 0 3.700 4l.8 5.400H79z" fill="#23262e"/><path d="M80.300 9.600h3.900l.9 5.600h-4.800z" fill="#3a3f4b"/>'
    + '<rect x="80" y="7.900" width="4.200" height="1.100" rx=".5" fill="hsl(var(--h) 90% 60%)"/>'
    + '<path d="M79.300 17q4 2.300 7.600-.1l.15 1.300q-3.800 2.500-7.750.6z" fill="#e1251b"/>'
    + '<circle cx="80.600" cy="19.300" r=".45" fill="#fff"/><circle cx="81.900" cy="19.700" r=".45" fill="#fff"/><rect x="1.100" y="13.800" width=".7" height="1.500" fill="#e1251b"/>'
    + '<g fill="#f08a24"><rect x="5" y="18.500" width="1.100" height=".6"/><rect x="30" y="18.500" width="1.100" height=".6"/><rect x="61.500" y="18.500" width="1.100" height=".6"/></g>'
    + '<rect x="49.500" y="18.500" width="3.300" height=".6" rx=".3" fill="#9a9ca3"/><rect x="53" y="18.500" width="1.800" height=".6" rx=".3" fill="#e1251b"/>'
    + '<g fill="#23262e"><circle cx="16.700" cy="21.300" r="3.100"/><circle cx="46.700" cy="21.300" r="3.100"/><circle cx="66.700" cy="21.300" r="3.100"/><circle cx="80.800" cy="21.600" r="2.700"/></g>'
    + '<g fill="#b9bcc2"><circle cx="16.700" cy="21.300" r="1.500"/><circle cx="46.700" cy="21.300" r="1.500"/><circle cx="66.700" cy="21.300" r="1.500"/><circle cx="80.800" cy="21.600" r="1.200"/></g></svg>';

  function sortedTrips() {
    const list = trips.map((t, i) => ({ t, i, d: pos ? distance(pos, t.from) : null }));
    if (pos) list.sort((a, b) => (a.d == null) - (b.d == null) || (a.d ?? 0) - (b.d ?? 0) || a.i - b.i);
    return list;
  }
  function tripDepartures(t) {
    const b = boards.get(t.from.id);
    if (!b || !b.deps) return null;
    const now = Date.now();
    return b.deps.filter((d) => d.expected - now > -20000 && viaStop(d, t.to));
  }

  function renderTrips() {
    updateGpsHint();
    el.editTrips.hidden = !trips.length;
    el.editTrips.textContent = editing ? 'Fertig' : 'Bearbeiten';
    el.tripList.classList.toggle('editing', editing);
    if (!trips.length) {
      el.tripList.innerHTML = '<li class="empty glass"><strong>Noch keine Fahrten</strong>Speichere eine Strecke wie «Lerchenfeld → Bahnhof». Dann siehst du hier sofort, wann dein Bus fährt.</li>';
      return;
    }
    el.tripList.querySelectorAll('.empty').forEach((n) => n.remove());
    const existing = new Map([...el.tripList.querySelectorAll('.trip')].map((n) => [n.dataset.id, n]));
    const list = sortedTrips();
    const keep = new Set(list.map(({ t }) => tripId(t)));
    existing.forEach((n, id) => { if (!keep.has(id)) { n.remove(); existing.delete(id); } });
    const fresh = [];
    list.forEach(({ t, d }, i) => {
      const id = tripId(t);
      let node = existing.get(id);
      if (!node) {
        node = document.createElement('li');
        node.className = 'trip glass';
        node.dataset.id = id;
        node.innerHTML = `<div class="trip-head"><span class="trip-route">${esc(short(t.from.name))}<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>${esc(short(t.to.name))}</span>
          <span class="trip-dist"></span><button class="trip-del" aria-label="Fahrt löschen"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div>
          <div class="trip-main"></div>
          <div class="track"><span class="track-line"></span><span class="mini-bus">${BUS_SVG}</span><span class="track-stop"></span></div>`;
        node.addEventListener('click', (e) => {
          if (e.target.closest('.trip-del')) { deleteTrip(t, node); return; }
          if (!editing) openTrip(t);
        });
        fresh.push(node);
      }
      node._trip = t;
      const near = d != null && i === 0 && d < 600;
      node.classList.toggle('near', near);
      node.querySelector('.trip-dist').textContent = d == null ? '' : near ? `in der Nähe · ${distText(d)}` : distText(d);
      const at = el.tripList.children[i];
      if (at !== node) el.tripList.insertBefore(node, at || null);
    });
    tickTrips();
    if (animate && fresh.length) gsap.from(fresh, { opacity: 0, y: 22, scale: .97, duration: .55, ease: 'power3.out', stagger: .07, clearProps: 'transform,opacity' });
  }

  const streaked = new Set();
  function tickTrips() {
    const now = Date.now();
    el.tripList.querySelectorAll('.trip').forEach((node) => {
      const t = node._trip;
      if (!t) return;
      const main = node.querySelector('.trip-main');
      const b = boards.get(t.from.id);
      const deps = tripDepartures(t);
      let sig, html;
      if (!deps) {
        sig = b && b.error ? 'err' : 'load';
        html = b && b.error ? '<p class="trip-msg">Keine Verbindung – neuer Versuch läuft</p>' : '<p class="trip-msg">Lade …</p>';
      } else if (!deps.length) {
        sig = 'none';
        html = '<p class="trip-msg">In den nächsten Minuten fährt kein Bus auf dieser Strecke</p>';
      } else {
        const d = deps[0];
        sig = `${d.key}|${d.delay}|${deps.slice(1, 3).map((x) => x.key).join()}`;
        const s = viaStop(d, t.to);
        const arr = s && s.arr ? `an ${fmt(s.arr)}` : '';
        html = `${badgeHTML(d.line, ' sm')}<div class="trip-count"><span class="big"></span><span class="unit"></span></div>${delayTag(d)}
          <div class="trip-next"><span class="arr">${arr}</span><span class="then"></span></div>`;
      }
      if (node.dataset.sig !== sig) { node.dataset.sig = sig; main.innerHTML = html; }
      const bus = node.querySelector('.mini-bus');
      if (!deps || !deps.length) { node.classList.add('idle'); return; }
      node.classList.remove('idle');
      const d = deps[0], c = countdown(d, now);
      const big = main.querySelector('.big'), unit = main.querySelector('.unit'), cnt = main.querySelector('.trip-count');
      if (big.textContent !== c.big) big.textContent = c.big;
      if (unit.textContent !== c.unit) unit.textContent = c.unit;
      cnt.className = 'trip-count ' + c.cls;
      // "danach in 11, 18 Min."
      const later = deps.slice(1, 3).map((x) => { const m = Math.max(0, Math.floor((x.expected - now) / 60000)); return m < 60 ? String(m) : fmt(x.expected); });
      const then = later.length ? `danach ${later.join(', ')}${later.every((x) => !x.includes(':')) ? ' Min.' : ''}` : 'letzter in dieser Stunde';
      const thenEl = main.querySelector('.then');
      if (thenEl.textContent !== then) thenEl.textContent = then;
      // Mini-Bus: fährt in den letzten 10 Minuten zur Haltestelle
      const p = 1 - Math.max(0, Math.min(1, c.diff / 600000));
      bus.style.setProperty('--h', lineHue(d.line));
      bus.style.left = `calc(${(p * 100).toFixed(1)}% - ${(p * 86).toFixed(1)}px)`;
      node.classList.toggle('arrived', c.cls === 'now');
      if (c.cls === 'now' && !streaked.has(d.key) && c.diff > -15000) { streaked.add(d.key); if (window.Scene) Scene.departure(lineHue(d.line)); }
    });
  }

  async function refreshTrips() {
    const ids = [...new Set(trips.map((t) => t.from.id))];
    await Promise.all(ids.map((id) => getBoard(id).then((b) => {
      // Koordinaten nachtragen, damit nach Entfernung sortiert werden kann
      if (b.station && b.station.lat != null) {
        let changed = false;
        trips.forEach((t) => { if (t.from.id === id && t.from.lat == null) { t.from.lat = b.station.lat; t.from.lon = b.station.lon; changed = true; } });
        if (changed) saveTrips();
      }
    }).catch(() => {})));
    if (view === 'trips') renderTrips();
  }

  function addTripEntry(from, to) {
    const t = { from: { id: from.id, name: from.name, lat: from.lat, lon: from.lon }, to: { id: to.id, name: to.name, lat: to.lat, lon: to.lon } };
    if (trips.some((x) => tripId(x) === tripId(t))) return false;
    trips = [...trips, t];
    return true;
  }
  function deleteTrip(t, node) {
    const done = () => { trips = trips.filter((x) => tripId(x) !== tripId(t)); saveTrips(); if (!trips.length) editing = false; renderTrips(); };
    if (animate) gsap.to(node, { opacity: 0, scale: .9, height: 0, paddingTop: 0, paddingBottom: 0, marginBottom: -12, duration: .35, ease: 'power2.in', onComplete: done });
    else done();
  }
  el.editTrips.addEventListener('click', () => { editing = !editing; renderTrips(); });
  el.addTrip.addEventListener('click', () => openSheet('tripFrom'));

  // Fahrt antippen -> ganze Liste für diese Strecke
  function openTrip(t) {
    if (!isVia(t.to.id)) { vias = [...vias, { id: t.to.id, name: t.to.name }]; saveVias(); }
    store.set(filterKey(t.from.id), { lines: [], via: t.to.id, mode: 'to' });
    setStation(t.from);
    switchView('station');
  }

  /* ======================================================================
     Haltestelle
     ====================================================================== */
  function setStation(st) {
    current = { id: st.id, name: st.name };
    store.set('bus-current', current);
    filter = loadFilter();
    const b = boards.get(current.id);
    departures = (b && b.deps) || [];
    lastUpdate = b && b.deps ? new Date(b.ts) : null;
    el.list.innerHTML = '';
  }
  function selectStation(st) {
    setStation(st);
    if (view !== 'station') { switchView('station'); return; }
    renderHeader(); renderChips(); renderFilters(); renderStatus();
    if (departures.length) renderList();
    loadStation();
  }

  async function loadStation({ force } = {}) {
    const id = current.id;
    if (!departures.length) renderSkeleton();
    else renderList();
    el.status.classList.add('loading');
    try {
      const b = await getBoard(id, force ? 0 : 20000);
      if (id !== current.id) return;
      departures = b.deps;
      lastUpdate = new Date(b.ts);
      loadError = false;
      if (b.station && b.station.name && b.station.name !== current.name) {
        current = { id, name: b.station.name };
        store.set('bus-current', current);
        renderHeader();
      }
      renderFilters();
      renderList();
    } catch {
      if (id !== current.id) return;
      loadError = true;
      if (!departures.length) renderError();
    } finally {
      el.status.classList.remove('loading');
      renderStatus();
    }
  }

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
    if (loadError) { el.statusText.textContent = lastUpdate ? `Offline · Stand ${fmt(lastUpdate)} · tippen zum Neuladen` : 'Keine Verbindung – tippen zum Neuladen'; return; }
    if (!lastUpdate) { el.statusText.textContent = 'Lade …'; return; }
    const s = Math.round((Date.now() - lastUpdate) / 1000);
    el.statusText.textContent = s < 5 ? 'Live · gerade aktualisiert' : `Live · vor ${s < 60 ? s + ' s' : Math.round(s / 60) + ' Min.'} aktualisiert`;
  }
  el.status.addEventListener('click', () => loadStation({ force: true }));

  /* ---------- Favoriten ---------- */
  function renderChips() {
    el.chips.innerHTML = '';
    const mk = (cls, html, onClick) => {
      const b = document.createElement('button');
      b.className = 'chip glass ' + cls;
      b.innerHTML = html;
      b.addEventListener('click', onClick);
      el.chips.appendChild(b);
    };
    const list = isFav(current.id) ? favs : [current, ...favs];
    for (const f of list) mk(f.id === current.id ? 'active' : '', esc(short(f.name)), () => { if (f.id !== current.id) selectStation(f); });
    if (hasGeo) mk('add', '<svg viewBox="0 0 24 24"><path d="M12 21s-6.500-5.600-6.500-11a6.500 6.500 0 0 1 13 0c0 5.400-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.300"/></svg>In der Nähe', () => openSheet('station', { nearby: true }));
    mk('add', '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/></svg>Suchen', () => openSheet('station'));
    const active = el.chips.querySelector('.active');
    if (active) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  function toggleFav(station) {
    if (isFav(station.id)) favs = favs.filter((f) => f.id !== station.id);
    else favs = [...favs, { id: station.id, name: station.name }];
    store.set('bus-favs', favs);
    renderHeader(); renderChips(); renderFavList();
    if (animate && station.id === current.id) gsap.fromTo(el.favBtn, { scale: .7 }, { scale: 1, duration: .5, ease: 'back.out(3)' });
  }
  el.favBtn.addEventListener('click', () => toggleFav(current));

  /* ---------- Filter (eingeklappt hinter dem Filter-Knopf) ---------- */
  const activeVia = () => (filter.via ? vias.find((v) => v.id === filter.via) : null);
  const usableVia = () => { const v = activeVia(); return v && !sameStop(v, current) ? v : null; };

  el.filterBtn.addEventListener('click', () => {
    const open = el.filters.hidden;
    el.filters.hidden = !open;
    el.filterBtn.setAttribute('aria-expanded', String(open));
    el.filterBtn.classList.toggle('on', open);
    if (open && animate) gsap.fromTo(el.filters, { opacity: 0, y: -10, scale: .98 }, { opacity: 1, y: 0, scale: 1, duration: .35, ease: 'power3.out', clearProps: 'transform,opacity' });
    renderActiveFilters();
  });

  function renderFilters() {
    const lines = [...new Set(departures.map((d) => d.line))].sort(sortLines);
    const allLines = [...new Set([...lines, ...filter.lines])].sort(sortLines); // gespeicherte Linien behalten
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
    renderActiveFilters();
  }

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
    mk('all' + (usableVia() ? '' : ' on'), 'Alle', () => setVia(''));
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
      let timer = null; // lange drücken = löschen
      chip.addEventListener('pointerdown', () => { timer = setTimeout(() => { chip._longPressed = true; deleteVia(v, chip, true); }, 550); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => chip.addEventListener(t, () => clearTimeout(timer)));
      chip.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    mk('add', '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Ziel', () => openSheet('via'));

    const v = usableVia();
    el.viaMode.hidden = !v;
    if (v) {
      const [to, not] = el.viaMode.querySelectorAll('button');
      to.textContent = `Über ${short(v.name)}`;
      not.textContent = `Nicht über ${short(v.name)}`;
      to.classList.toggle('on', filter.mode !== 'not');
      not.classList.toggle('on', filter.mode === 'not');
    }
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
    saveFilter(); renderVia(); renderActiveFilters(); renderList();
  }
  el.viaMode.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || filter.mode === b.dataset.mode) return;
    filter.mode = b.dataset.mode;
    saveFilter(); renderVia(); renderActiveFilters(); renderList();
  });

  // Aktive Filter als kleine Marken unter dem Titel (auch wenn der Filter eingeklappt ist)
  function renderActiveFilters() {
    const v = usableVia();
    const n = filter.lines.length + (v ? 1 : 0);
    el.filterCount.hidden = !n;
    el.filterCount.textContent = n;
    el.activeFilters.innerHTML = '';
    if (!el.filters.hidden) return;
    const x = '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    const mk = (html, onClick, hue) => {
      const b = document.createElement('button');
      b.className = 'af' + (hue != null ? ' line' : '');
      if (hue != null) b.style.setProperty('--h', hue);
      b.innerHTML = html + x;
      b.addEventListener('click', onClick);
      el.activeFilters.appendChild(b);
    };
    if (v) mk(`${filter.mode === 'not' ? 'nicht über' : 'über'} ${esc(short(v.name))}`, () => setVia(''));
    [...filter.lines].sort(sortLines).forEach((l) => mk(`Linie ${esc(l)}`, () => {
      filter.lines = filter.lines.filter((y) => y !== l); saveFilter(); renderFilters(); renderList();
    }, lineHue(l)));
  }

  /* ---------- Abfahrtsliste (schlank: Details beim Antippen) ---------- */
  function visibleDepartures() {
    const now = Date.now(), v = usableVia();
    return departures.filter((d) =>
      d.expected - now > -30000 &&
      (!filter.lines.length || filter.lines.includes(d.line)) &&
      (!v || (filter.mode === 'not' ? !viaStop(d, v) : !!viaStop(d, v))));
  }
  function renderSkeleton() {
    el.list.innerHTML = Array.from({ length: 6 }, () => '<li class="skeleton glass"></li>').join('');
    if (animate) gsap.fromTo('.skeleton', { opacity: .25 }, { opacity: .7, duration: .8, repeat: -1, yoyo: true, stagger: .1 });
  }
  function renderError() {
    el.list.innerHTML = '<li class="empty glass"><strong>Keine Verbindung</strong>Die Abfahrten konnten nicht geladen werden.<br><button id="retry">Nochmal versuchen</button></li>';
    $('#retry').addEventListener('click', () => loadStation({ force: true }));
  }

  function itemHTML(d) {
    const times = d.delay !== 0 && d.live ? `<s>${fmt(d.planned)}</s> <b>${fmt(d.expected)}</b>` : `<b>${fmt(d.expected)}</b>`;
    const plat = d.platform ? `<span>Kante ${esc(d.platform)}</span>` : '';
    let via = '';
    const v = usableVia();
    if (v && filter.mode !== 'not') {
      const s = viaStop(d, v);
      if (s && s.arr) via = `<div class="via-info">an ${esc(short(s.name))} ${fmt(s.arr)} <span>· ${Math.max(1, Math.round((s.arr - d.expected) / 60000))} Min.</span></div>`;
    }
    return `${badgeHTML(d.line)}
      <div class="mid"><div class="dest-row"><span class="dest">${esc(short(d.to))}</span>${delayTag(d)}</div>${via}
        <div class="details"><span>${times}</span>${plat}${delayTag(d, true)}</div></div>
      <div class="count"><span class="big"></span><span class="unit"></span></div>`;
  }

  function renderList() {
    const items = visibleDepartures();
    el.list.querySelectorAll('.skeleton, .empty').forEach((n) => { if (hasGsap) gsap.killTweensOf(n); n.remove(); });
    if (!items.length) {
      el.list.querySelectorAll('.dep').forEach((n) => n.remove());
      const filtered = filter.lines.length || usableVia();
      el.list.innerHTML = filtered
        ? '<li class="empty glass"><strong>Keine Abfahrten</strong>Für diesen Filter fährt gerade nichts.<br><button id="resetF">Filter zurücksetzen</button></li>'
        : '<li class="empty glass"><strong>Keine Abfahrten</strong>An dieser Haltestelle fährt in nächster Zeit nichts.</li>';
      const r = $('#resetF');
      if (r) r.addEventListener('click', () => { filter = { lines: [], via: '', mode: 'to' }; saveFilter(); renderFilters(); renderList(); });
      return;
    }
    const sig = `${filter.via}|${filter.mode}|${lastUpdate ? lastUpdate.getTime() : 0}`;
    const existing = new Map([...el.list.querySelectorAll('.dep')].map((n) => [n.dataset.key, n]));
    const keep = new Set(items.map((d) => d.key));
    const fresh = [];
    existing.forEach((node, key) => {
      if (keep.has(key)) return;
      existing.delete(key);
      if (animate) gsap.to(node, { opacity: 0, x: -30, height: 0, paddingTop: 0, paddingBottom: 0, marginTop: -8, duration: .4, ease: 'power2.in', onComplete: () => node.remove() });
      else node.remove();
    });
    items.forEach((d, i) => {
      let node = existing.get(d.key);
      if (!node) {
        node = document.createElement('li');
        node.className = 'dep glass';
        node.dataset.key = d.key;
        node.innerHTML = itemHTML(d);
        node.addEventListener('click', () => node.classList.toggle('open'));
        fresh.push(node);
      } else if (node.dataset.delay !== String(d.delay) || node.dataset.live !== String(d.live)) {
        node.innerHTML = itemHTML(d); // Verspätung hat sich geändert -> aufleuchten lassen
        const tag = node.querySelector('.tag');
        if (animate && tag) gsap.fromTo(tag, { scale: 1.5, filter: 'brightness(1.6)' }, { scale: 1, filter: 'brightness(1)', duration: .7, ease: 'elastic.out(1, .5)' });
      } else if (node.dataset.sig !== sig) {
        node.innerHTML = itemHTML(d);
      }
      node.dataset.delay = d.delay;
      node.dataset.live = d.live;
      node.dataset.sig = sig;
      node._dep = d;
      const at = el.list.children[i];
      if (at !== node) el.list.insertBefore(node, at || null);
    });
    tickStation();
    if (animate && fresh.length) gsap.from(fresh, { opacity: 0, y: 20, scale: .97, duration: .5, ease: 'power3.out', stagger: .035, clearProps: 'transform,opacity' });
  }

  function tickStation() {
    const now = Date.now();
    el.list.querySelectorAll('.dep').forEach((node) => {
      const d = node._dep;
      if (!d) return;
      const c = countdown(d, now);
      const cnt = node.querySelector('.count'), big = cnt.querySelector('.big'), unit = cnt.querySelector('.unit');
      if (big.textContent !== c.big) big.textContent = c.big;
      if (unit.textContent !== c.unit) unit.textContent = c.unit;
      const want = 'count' + (c.cls ? ' ' + c.cls : '');
      if (cnt.className !== want) cnt.className = want;
      node.classList.toggle('gone', c.diff < -15000);
      if (c.cls === 'now' && !streaked.has(d.key) && c.diff > -15000) { streaked.add(d.key); if (window.Scene) Scene.departure(lineHue(d.line)); }
    });
    renderStatus();
  }

  /* ======================================================================
     Sheets (Suche & Aussehen)
     ====================================================================== */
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
    } else { el.backdrop.style.opacity = 1; s.style.transform = 'translateY(0)'; }
  }
  function hideSheet() {
    const s = openSheetEl;
    if (!s) return;
    openSheetEl = null;
    el.search.blur();
    el.backdrop.classList.remove('open');
    const done = () => { s.style.visibility = 'hidden'; };
    if (animate) {
      gsap.to(el.backdrop, { opacity: 0, duration: .25 });
      gsap.to(s, { y: '110%', duration: .4, ease: 'power3.in', onComplete: done });
    } else { el.backdrop.style.opacity = 0; s.style.transform = 'translateY(110%)'; done(); }
  }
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

  /* ---------- Such-Sheet: Haltestelle · Ziel · neue Fahrt (Start / Ziel) ---------- */
  const ICONS = {
    bus: '<svg viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="15" rx="3"/><path d="M5 11h14M8 18.5V21M16 18.5V21"/><circle cx="8.5" cy="15" r=".6"/><circle cx="15.5" cy="15" r=".6"/></svg>',
    train: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="14" rx="4"/><path d="M6 10h12M8 21l2-4M16 21l-2-4"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 12h7"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>',
    go: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-6.500-5.600-6.500-11a6.500 6.500 0 0 1 13 0c0 5.400-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.300"/></svg>',
  };
  let sheetMode = 'station'; // station | via | tripFrom | tripTo
  let pendingFrom = null, returnToo = true;

  function setSheetMode(mode) {
    sheetMode = mode;
    const from = pendingFrom ? short(pendingFrom.name) : '';
    el.search.value = '';
    el.search.placeholder = { station: 'Haltestelle suchen', via: 'Ziel suchen, z. B. Lerchenfeld', tripFrom: 'Start-Haltestelle suchen', tripTo: 'Ziel-Haltestelle suchen' }[mode];
    el.sheetStep.hidden = mode === 'station' || mode === 'via';
    el.sheetStep.innerHTML = mode === 'tripFrom' ? '<b>Neue Fahrt · Schritt 1 von 2</b>Wo steigst du ein?'
      : mode === 'tripTo' ? `<b>Neue Fahrt · Schritt 2 von 2</b>Wohin ab ${esc(from)}?` : '';
    el.favHead.textContent = mode === 'via' ? 'Deine Ziele' : 'Favoriten';
    el.results.innerHTML = '';
    el.resultsHead.hidden = true;
    renderSheetExtra();
    renderFavList();
    if (mode === 'via' || mode === 'tripTo') showSuggestions();
  }

  function openSheet(mode, opts = {}) {
    if (mode === 'tripFrom') { pendingFrom = null; returnToo = true; }
    setSheetMode(mode);
    showSheet(el.sheet);
    if (opts.nearby) showNearby();
    else if (mode === 'station') setTimeout(() => el.search.focus(), animate ? 250 : 0);
  }

  function renderSheetExtra() {
    el.sheetExtra.innerHTML = '';
    if ((sheetMode === 'station' || sheetMode === 'tripFrom') && hasGeo) {
      const b = document.createElement('button');
      b.className = 'result wide';
      b.innerHTML = `<span class="r-ico accent">${ICONS.pin}</span><span class="r-name">${sheetMode === 'tripFrom' ? 'Mein Standort' : 'In der Nähe'}<small>Haltestellen um dich herum</small></span><span class="r-act">${ICONS.go}</span>`;
      b.addEventListener('click', showNearby);
      el.sheetExtra.appendChild(b);
    }
    if (sheetMode === 'tripTo') {
      const row = document.createElement('button');
      row.className = 'fx-row';
      row.setAttribute('role', 'switch');
      row.setAttribute('aria-checked', String(returnToo));
      row.innerHTML = '<span class="fx-text"><b>Auch Rückfahrt anlegen</b><small>Speichert die Strecke gleich in beide Richtungen</small></span><span class="switch"></span>';
      row.addEventListener('click', () => { returnToo = !returnToo; row.setAttribute('aria-checked', String(returnToo)); });
      el.sheetExtra.appendChild(row);
    }
  }

  async function showNearby() {
    el.resultsHead.textContent = 'In der Nähe';
    el.resultsHead.hidden = false;
    el.results.innerHTML = '<li class="r-empty">Suche Standort …</li>';
    try {
      const list = await nearbyStations();
      if (!list) { el.results.innerHTML = '<li class="r-empty">Standort nicht verfügbar.</li>'; return; }
      el.results.innerHTML = list.length ? '' : '<li class="r-empty">Keine Haltestelle in der Nähe gefunden.</li>';
      list.forEach((s) => el.results.appendChild(resultRow(s, 'found')));
      if (animate) gsap.from(el.results.children, { opacity: 0, y: 10, duration: .35, stagger: .03, ease: 'power2.out', clearProps: 'all' });
    } catch { el.results.innerHTML = '<li class="r-empty">Suche fehlgeschlagen – keine Verbindung?</li>'; }
  }

  // kind: 'saved' (Liste unten, mit Entfernen) oder 'found' (Suchergebnis/Vorschlag)
  function resultRow(st, kind) {
    const mode = sheetMode;
    const li = document.createElement('li');
    li.className = 'result';
    const parts = st.name.includes(',') ? [st.name.split(',').slice(1).join(',').trim(), st.name.split(',')[0]] : [st.name, ''];
    const sub = [parts[1], st.distance != null ? distText(st.distance) : ''].filter(Boolean).join(' · ');
    let actCls = '', actIco = ICONS.star, actLabel = 'Favorit';
    const removable = kind === 'saved' && (mode === 'station' || mode === 'via');
    if (removable) { actCls = ' del'; actIco = ICONS.del; actLabel = mode === 'via' ? 'Ziel entfernen' : 'Favorit entfernen'; }
    else if (mode === 'via') { actIco = ICONS.plus; actLabel = 'Als Ziel wählen'; }
    else if (mode === 'tripFrom' || mode === 'tripTo') { actIco = ICONS.go; actLabel = 'Auswählen'; }
    else if (isFav(st.id)) actCls = ' on';
    li.innerHTML = `<span class="r-ico">${st.icon === 'train' ? ICONS.train : ICONS.bus}</span>
      <button class="r-name">${esc(parts[0])}${sub ? `<small>${esc(sub)}</small>` : ''}</button>
      <button class="r-act${actCls}" aria-label="${actLabel}">${actIco}</button>`;
    const pick = () => {
      if (mode === 'via') pickVia(st);
      else if (mode === 'tripFrom') pickTripFrom(st);
      else if (mode === 'tripTo') pickTripTo(st);
      else { hideSheet(); selectStation(st); }
    };
    li.querySelector('.r-name').addEventListener('click', pick);
    li.querySelector('.r-act').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (mode === 'via') { removable ? removeVia(st) : pickVia(st); return; }
      if (mode !== 'station') { pick(); return; }
      toggleFav(st);
      if (!removable) {
        btn.classList.toggle('on', isFav(st.id));
        if (animate) gsap.fromTo(btn, { scale: .6, rotate: -30 }, { scale: 1, rotate: 0, duration: .5, ease: 'back.out(3)' });
      }
    });
    return li;
  }

  function pickVia(st) {
    if (!isVia(st.id)) { vias = [...vias, { id: st.id, name: st.name }]; saveVias(); }
    filter.via = st.id; filter.mode = 'to';
    saveFilter(); hideSheet(); renderVia(); renderActiveFilters(); renderList();
  }
  function removeVia(st) {
    vias = vias.filter((v) => v.id !== st.id);
    saveVias();
    if (filter.via === st.id) { filter.via = ''; filter.mode = 'to'; saveFilter(); renderList(); }
    renderVia(); renderActiveFilters(); renderFavList();
  }
  function pickTripFrom(st) {
    pendingFrom = st;
    setSheetMode('tripTo');
    if (animate) gsap.fromTo([el.sheetStep, el.sheetExtra], { opacity: 0, x: 20 }, { opacity: 1, x: 0, duration: .35, ease: 'power3.out', clearProps: 'all' });
  }
  function pickTripTo(st) {
    if (sameStop(st, pendingFrom)) { toast('Start und Ziel sind dieselbe Haltestelle.'); return; }
    const added = addTripEntry(pendingFrom, st);
    const back = returnToo && addTripEntry(st, pendingFrom);
    saveTrips();
    hideSheet();
    toast(added || back ? (back && added ? 'Fahrt in beide Richtungen gespeichert.' : 'Fahrt gespeichert.') : 'Diese Fahrt gibt es schon.');
    if (view !== 'trips') switchView('trips'); else { renderTrips(); refreshTrips(); }
  }

  // Vorschläge: Haltestellen, die die Busse von hier aus anfahren
  async function showSuggestions() {
    const mode = sheetMode;
    const base = mode === 'tripTo' ? pendingFrom : current;
    el.resultsHead.textContent = mode === 'tripTo' ? `Haltestellen ab ${short(base.name)}` : 'Haltestellen auf deinen Linien';
    let deps = (boards.get(base.id) || {}).deps;
    if (!deps) {
      el.resultsHead.hidden = false;
      el.results.innerHTML = '<li class="r-empty">Lade Vorschläge …</li>';
      try { deps = (await getBoard(base.id)).deps; } catch { deps = []; }
      if (sheetMode !== mode || el.search.value.trim().length >= 2) return;
    }
    const count = new Map();
    for (const d of deps) {
      if (mode === 'via' && filter.lines.length && !filter.lines.includes(d.line)) continue;
      for (const s of d.stops) {
        if (sameStop(s, base) || (mode === 'via' && isVia(s.id))) continue;
        const c = count.get(s.id) || { id: s.id, name: s.name, n: 0 };
        c.n++;
        count.set(s.id, c);
      }
    }
    const list = [...count.values()].sort((a, b) => b.n - a.n || short(a.name).localeCompare(short(b.name), 'de')).slice(0, 18);
    el.results.innerHTML = '';
    el.resultsHead.hidden = !list.length;
    list.forEach((s) => el.results.appendChild(resultRow(s, 'found')));
  }

  function renderFavList() {
    el.favList.innerHTML = '';
    const mode = sheetMode;
    el.favHead.hidden = mode === 'tripTo';
    if (mode === 'tripTo') return;
    const list = mode === 'via' ? vias : favs;
    if (!list.length) {
      el.favList.innerHTML = `<li class="r-empty">${mode === 'via' ? 'Noch keine Ziele – wähle oben eine Haltestelle.' : 'Noch keine Favoriten – tippe auf den Stern.'}</li>`;
      return;
    }
    list.forEach((f) => el.favList.appendChild(resultRow(f, 'saved')));
  }

  let searchTimer = null, searchCtrl = null;
  el.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = el.search.value.trim();
    if (q.length < 2) {
      if (sheetMode === 'via' || sheetMode === 'tripTo') showSuggestions();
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
        for (const s of data.stations || []) {
          if (s.id && !all.some((a) => a.id === s.id)) all.push({ id: s.id, name: s.name, icon: s.icon, lat: s.coordinate && s.coordinate.x, lon: s.coordinate && s.coordinate.y });
        }
      }
      el.resultsHead.textContent = 'Ergebnisse';
      el.resultsHead.hidden = false;
      el.results.innerHTML = '';
      if (!all.length) { el.results.innerHTML = '<li class="r-empty">Keine Haltestelle gefunden.</li>'; return; }
      all.slice(0, 12).forEach((s) => el.results.appendChild(resultRow(s, 'found')));
      if (animate) gsap.from(el.results.children, { opacity: 0, y: 10, duration: .35, stagger: .03, ease: 'power2.out', clearProps: 'all' });
    } catch (err) {
      if (err.name === 'AbortError') return;
      el.resultsHead.hidden = false;
      el.results.innerHTML = '<li class="r-empty">Suche fehlgeschlagen – keine Verbindung?</li>';
    }
  }

  /* ======================================================================
     Hintergründe & Jahreszeiten
     ====================================================================== */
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
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = (m.media.includes('dark') ? t.dark : t.light).base; });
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

  /* ---------- Hintergrund-Bewegung ---------- */
  if (animate) {
    document.querySelectorAll('.blob').forEach((b, i) => {
      const drift = () => gsap.to(b, {
        x: gsap.utils.random(-18, 18) + 'vmax', y: gsap.utils.random(-18, 18) + 'vmax',
        scale: gsap.utils.random(.85, 1.2), duration: gsap.utils.random(9, 15), ease: 'sine.inOut', onComplete: drift,
      });
      gsap.delayedCall(i * .4, drift);
    });
  }

  /* ======================================================================
     Start
     ====================================================================== */
  applyTheme(false);
  updateGreeting();
  if (window.Scene) Scene.onWeather(updateGreeting);
  switchView('trips', { instant: true });
  if (animate) gsap.from('#viewTrips .top, #viewTrips .sec-head, .tabbar', { opacity: 0, y: 16, duration: .7, ease: 'power3.out', stagger: .08, clearProps: 'transform,opacity' });

  const refreshVisible = () => { if (view === 'trips') refreshTrips(); else loadStation(); };
  setInterval(() => { if (view === 'trips') tickTrips(); else tickStation(); }, 1000);
  setInterval(() => { if (!document.hidden) refreshVisible(); }, REFRESH_MS);
  setInterval(updateGreeting, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    updateGreeting();
    refreshVisible();
    if (gpsOn && view === 'trips') locate();
  });
  window.addEventListener('online', refreshVisible);
})();
