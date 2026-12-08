/* Bus St. Gallen – lebendiger Hintergrund
   Live-Wetter (Open-Meteo), Tageszeit-Licht, St. Galler Skyline, Kippen (Parallax),
   Festtage, Jahreszeiten-Details und Lichtstreif bei Abfahrt.
   Vorschau per URL: ?wetter=rain|snow|fog|clear|cloudy|storm  ?zeit=dawn|day|golden|dusk|night
                     ?fest=advent|weihnachten|silvester|ostern|olma */
window.Scene = (() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const hasGsap = typeof window.gsap !== 'undefined';
  const animate = hasGsap && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const params = new URLSearchParams(location.search);
  const LAT = 47.4239, LON = 9.3748; // St. Gallen
  const R = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const store = {
    get(k, f) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : f; } catch { return f; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const DEFAULTS = { weather: true, daytime: true, skyline: true, tilt: false, holidays: true, season: true, streak: true };
  const cfg = { ...DEFAULTS, ...store.get('bus-fx', {}) };
  const saveCfg = () => store.set('bus-fx', cfg);

  const bg = $('.bg');
  const fxEl = $('.fx'), extras = $('.extras'), lightsEl = $('.lights'), bursts = $('.bursts'), streaks = $('.streaks');
  let theme = { id: 'aurora', fx: null };
  let weather = null; // { code, sunrise, sunset }

  /* ---------- Hilfen: Zeit in St. Gallen ---------- */
  function zurichNow() {
    const parts = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hour12: false })
      .formatToParts(new Date()).reduce((o, p) => (o[p.type] = p.value, o), {});
    return { y: +parts.year, m: +parts.month - 1, d: +parts.day, h: (+parts.hour % 24) + (+parts.minute) / 60 };
  }
  // Ungefähre Sonnenauf-/untergänge pro Monat (falls keine Wetterdaten)
  const SUNRISE = [8.1, 7.6, 6.9, 6.8, 6.0, 5.5, 5.7, 6.3, 7.0, 7.7, 7.4, 8.0];
  const SUNSET = [16.9, 17.7, 18.4, 20.1, 20.8, 21.4, 21.3, 20.6, 19.6, 18.6, 17.0, 16.6];

  function phase() {
    if (params.get('zeit')) return params.get('zeit');
    if (!cfg.daytime) return 'day';
    const t = zurichNow();
    const sr = weather ? weather.sunrise : SUNRISE[t.m];
    const ss = weather ? weather.sunset : SUNSET[t.m];
    const h = t.h;
    if (h < sr - 0.75 || h > ss + 0.75) return 'night';
    if (h <= sr + 0.75) return 'dawn';
    if (h >= ss - 1.25 && h <= ss) return 'golden';
    if (h > ss) return 'dusk';
    return 'day';
  }

  function weatherKind() {
    if (params.get('wetter')) return params.get('wetter');
    if (!cfg.weather || !weather) return '';
    const c = weather.code;
    if (c <= 1) return 'clear';
    if (c <= 3) return 'cloudy';
    if (c === 45 || c === 48) return 'fog';
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
    if (c >= 95) return 'storm';
    if (c >= 51) return 'rain';
    return '';
  }

  /* ---------- Festtage ---------- */
  function easter(y) { // Gregorianischer Osteralgorithmus
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }
  const HOLIDAYS = {
    advent: { name: 'Advent', lights: true, fx: null },
    weihnachten: { name: 'Weihnachten', lights: true, fx: 'goldstars' },
    silvester: { name: 'Silvester', fireworks: true, fx: 'goldstars' },
    ostern: { name: 'Ostern', fx: 'eggs' },
    olma: { name: 'OLMA', fx: 'confetti' },
  };
  function holiday() {
    if (params.get('fest')) return HOLIDAYS[params.get('fest')] || null;
    if (!cfg.holidays) return null;
    const t = zurichNow();
    const today = new Date(t.y, t.m, t.d);
    if ((t.m === 11 && t.d === 31 && t.h >= 17) || (t.m === 0 && t.d === 1)) return HOLIDAYS.silvester;
    if (t.m === 11 && t.d >= 24 && t.d <= 26) return HOLIDAYS.weihnachten;
    const xmasEve = new Date(t.y, 11, 24);
    const advent1 = new Date(t.y, 11, 24 - xmasEve.getDay() - 21); // 4. Sonntag vor Weihnachten
    if (today >= advent1 && t.m === 11 && t.d < 24) return HOLIDAYS.advent;
    const e = easter(t.y), diff = Math.round((today - e) / 86400000);
    if (diff >= -2 && diff <= 1) return HOLIDAYS.ostern;
    // OLMA: beginnt am Donnerstag ab dem 8. Oktober, dauert 11 Tage
    const olma = new Date(t.y, 9, 8);
    olma.setDate(8 + ((4 - olma.getDay() + 7) % 7));
    const od = Math.round((today - olma) / 86400000);
    if (od >= 0 && od <= 10) return HOLIDAYS.olma;
    return null;
  }

  /* ---------- Skyline ---------- */
  function buildSkyline() {
    const base = 232;
    let seed = 11;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    let houses = '', wins = '';
    let x = 30;
    while (x < 1170) {
      if (x > 470 && x < 735) { x = 735; continue; }
      const w = 30 + rnd() * 46, h = 26 + rnd() * 50, roof = 9 + rnd() * 16;
      houses += `<path d="M${x.toFixed(1)} ${base}V${(base - h).toFixed(1)}L${(x + w / 2).toFixed(1)} ${(base - h - roof).toFixed(1)}L${(x + w).toFixed(1)} ${(base - h).toFixed(1)}V${base}Z"/>`;
      const cols = Math.max(1, Math.floor((w - 8) / 12)), rows = Math.max(1, Math.floor((h - 10) / 15));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        if (rnd() < 0.42) wins += `<rect x="${(x + 6 + c * ((w - 12) / cols)).toFixed(1)}" y="${(base - h + 7 + r * 15).toFixed(1)}" width="5" height="7" rx="1"/>`;
      }
      x += w + 3 + rnd() * 16;
    }
    // Kathedrale mit Doppeltürmen
    const tower = (cx) => `<rect x="${cx - 17}" y="100" width="34" height="132"/><rect x="${cx - 13}" y="80" width="26" height="22"/>
      <ellipse cx="${cx}" cy="76" rx="15" ry="14"/><rect x="${cx - 3}" y="52" width="6" height="14"/><circle cx="${cx}" cy="50" r="3.5"/>
      <rect x="${cx - 1}" y="36" width="2" height="12"/><rect x="${cx - 5}" y="40" width="10" height="2"/>`;
    const cathedral = `<path d="M488 232V172L600 142L712 172V232Z"/>${tower(565)}${tower(635)}
      <path d="M712 232V182Q745 150 778 182V232Z"/>`;
    const clocks = '<circle cx="565" cy="122" r="5"/><circle cx="635" cy="122" r="5"/>';
    const hillB = 'M0 162C120 122 260 152 380 120S620 72 760 112S1020 98 1200 130';
    const hillF = 'M0 240C200 224 380 238 600 232S980 222 1200 236';
    $('.skyline').innerHTML = `<svg viewBox="0 0 1200 260" preserveAspectRatio="xMidYMax slice">
      <path class="hb" d="${hillB}V260H0Z"/><path class="snowline" d="${hillB}"/>
      <g class="city">${houses}${cathedral}</g><g class="wins">${wins}${clocks}</g>
      <path class="hf" d="${hillF}V260H0Z"/><path class="snowline" d="${hillF}"/></svg>`;
  }

  /* ---------- Sterne ---------- */
  function buildStars() {
    const s = $('.stars');
    s.innerHTML = '';
    for (let i = 0; i < 34; i++) {
      const st = document.createElement('i');
      st.style.left = R(0, 100) + '%';
      st.style.top = R(0, 62) + '%';
      st.style.transform = `scale(${R(.5, 1.3).toFixed(2)})`;
      s.appendChild(st);
      if (animate) gsap.to(st, { opacity: R(.15, .5), duration: R(1, 3), repeat: -1, yoyo: true, ease: 'sine.inOut', delay: R(0, 3) });
    }
  }

  /* ---------- Partikel ---------- */
  const LEAF = '<svg viewBox="0 0 24 24"><path d="M5 19C4 11 9 4 20 4c0 10-6 16-14 15.5L4 22l-.8-.8L5 19z"/></svg>';
  const COUNT = { snow: 26, petals: 14, leaves: 12, glow: 16, rain: 55, eggs: 10, confetti: 34, goldstars: 16 };
  const DUR = { snow: [10, 18], petals: [12, 20], leaves: [11, 17], glow: [14, 24], rain: [.7, 1.2], eggs: [10, 16], confetti: [6, 10], goldstars: [14, 22] };

  function startParticles(type) {
    if (fxEl.dataset.type === (type || '')) return;
    fxEl.dataset.type = type || '';
    if (hasGsap) gsap.killTweensOf(fxEl.querySelectorAll('*'));
    fxEl.innerHTML = '';
    if (!type || !animate || !COUNT[type]) return;
    for (let i = 0; i < COUNT[type]; i++) {
      const p = document.createElement('span');
      p.className = 'p p-' + type;
      const inner = document.createElement('span');
      inner.className = 'pi';
      if (type === 'leaves') { inner.innerHTML = LEAF; inner.style.color = pick(['#e8590c', '#d9480f', '#f08c00', '#c92a2a', '#b5651d']); }
      if (type === 'petals') inner.style.color = pick(['#ffb3cf', '#ff9ec0', '#ffd1e0', '#ffffff']);
      if (type === 'eggs') inner.style.color = pick(['#ffb3c7', '#a8e0ff', '#fff0a0', '#c3f0b8', '#d9c8ff']);
      if (type === 'confetti') inner.style.color = pick(['#e5383b', '#ffffff', '#2f7cf6', '#ffc83d', '#10a35a']);
      if (type === 'goldstars') inner.textContent = '✦';
      p.appendChild(inner);
      fxEl.appendChild(p);
      if (type !== 'glow' && type !== 'rain') {
        gsap.to(inner, { x: R(15, 45), rotation: type === 'snow' || type === 'goldstars' ? 0 : R(-60, 60), duration: R(1.8, 3.5), ease: 'sine.inOut', repeat: -1, yoyo: true });
      }
      if (type === 'goldstars') gsap.to(inner, { opacity: .3, duration: R(.8, 1.6), repeat: -1, yoyo: true, ease: 'sine.inOut' });
      drop(p, type, true);
    }
  }
  function drop(p, type, first) {
    const W = innerWidth, H = innerHeight, up = type === 'glow';
    const dur = R(...DUR[type]);
    const startY = up ? H + 30 : -30, endY = up ? -40 : H + 40;
    const y0 = first ? R(-30, H) : startY;
    const frac = Math.abs(endY - y0) / Math.abs(endY - startY);
    const spin = type === 'leaves' || type === 'petals' || type === 'confetti' || type === 'eggs';
    gsap.set(p, {
      x: R(-20, W + 20), y: y0, scale: type === 'snow' ? R(.4, 1.1) : R(.7, 1.25),
      opacity: up ? R(.4, .9) : type === 'rain' ? R(.4, .9) : R(.55, .95), rotation: spin ? R(0, 360) : 0,
    });
    gsap.to(p, {
      y: endY, x: type === 'rain' ? `-=${R(50, 90)}` : `+=${R(-60, 60)}`,
      rotation: spin ? `+=${R(-200, 200) * (type === 'confetti' ? 3 : 1)}` : '+=0',
      duration: dur * frac, ease: 'none', onComplete: () => drop(p, type, false),
    });
  }

  /* ---------- Wiederkehrende Effekte ---------- */
  const loops = {};
  function startLoop(name, min, max, fn) {
    if (loops[name] || !animate) return;
    const next = () => { loops[name] = gsap.delayedCall(R(min, max), () => { fn(); next(); }); };
    next();
  }
  function stopLoop(name) { if (loops[name]) { loops[name].kill(); delete loops[name]; } }

  function gust() { // Herbst: Windstoss
    gsap.timeline().to(fxEl, { x: R(90, 160), duration: 1.3, ease: 'power2.out' }).to(fxEl, { x: 0, duration: 4, ease: 'sine.inOut' });
    for (let i = 0; i < 6; i++) {
      const l = document.createElement('span');
      l.className = 'p p-leaves';
      l.innerHTML = `<span class="pi" style="color:${pick(['#e8590c', '#f08c00', '#c92a2a'])}">${LEAF}</span>`;
      extras.appendChild(l);
      const y = R(innerHeight * .15, innerHeight * .8);
      gsap.fromTo(l, { x: -30, y, rotation: R(0, 360) }, {
        x: innerWidth + 40, y: y + R(-80, 80), rotation: `+=${R(300, 700)}`, duration: R(1.6, 2.6), delay: R(0, .5), ease: 'power1.in',
        onComplete: () => l.remove(),
      });
    }
  }

  function butterfly() { // Frühling
    const b = document.createElement('div');
    b.className = 'butterfly';
    const col = pick(['#ff8fb8', '#ffc83d', '#8ab8ff', '#b78cff']);
    b.innerHTML = `<svg viewBox="0 0 40 30"><g class="w1"><path d="M20 15C14 2 2 2 4 12c1 5 9 5 16 3z" fill="${col}"/><path d="M20 15c-6 3-13 6-11 11 2 3 9 0 11-11z" fill="${col}" opacity=".8"/></g>
      <g class="w2"><path d="M20 15C26 2 38 2 36 12c-1 5-9 5-16 3z" fill="${col}"/><path d="M20 15c6 3 13 6 11 11-2 3-9 0-11-11z" fill="${col}" opacity=".8"/></g>
      <rect x="19.2" y="9" width="1.6" height="13" rx=".8" fill="#5a4a3a"/></svg>`;
    extras.appendChild(b);
    const ltr = Math.random() < .5, W = innerWidth, H = innerHeight;
    const y0 = R(H * .2, H * .7);
    gsap.set(b, { x: ltr ? -40 : W + 40, y: y0, scaleX: ltr ? 1 : -1 });
    gsap.to(b.querySelectorAll('.w1, .w2'), { scaleX: .25, transformOrigin: '50% 50%', duration: .14, repeat: -1, yoyo: true, ease: 'sine.inOut' });
    gsap.to(b, { y: `+=${R(-60, 60)}`, duration: R(1.2, 2), repeat: -1, yoyo: true, ease: 'sine.inOut' });
    gsap.to(b, { x: ltr ? W + 40 : -40, duration: R(9, 13), ease: 'none', onComplete: () => { gsap.killTweensOf(b); gsap.killTweensOf(b.querySelectorAll('g')); b.remove(); } });
  }

  function firework() { // Silvester
    const x = R(innerWidth * .12, innerWidth * .88), y = R(innerHeight * .08, innerHeight * .45);
    const hue = Math.floor(R(0, 360));
    const n = 26;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('i');
      s.className = 'spark';
      s.style.background = `hsl(${hue + R(-25, 25)} 95% 60%)`;
      s.style.boxShadow = `0 0 8px hsl(${hue} 95% 60%)`;
      bursts.appendChild(s);
      const a = (i / n) * Math.PI * 2, d = R(60, 120);
      gsap.fromTo(s, { x, y, opacity: 1, scale: 1 }, {
        x: x + Math.cos(a) * d, y: y + Math.sin(a) * d + 30, opacity: 0, scale: .3,
        duration: R(1.1, 1.7), ease: 'power2.out', onComplete: () => s.remove(),
      });
    }
  }

  function lightning() { // Gewitter
    gsap.timeline().set('.flash', { opacity: 0 })
      .to('.flash', { opacity: .55, duration: .06 }).to('.flash', { opacity: 0, duration: .12 })
      .to('.flash', { opacity: .35, duration: .05, delay: .1 }).to('.flash', { opacity: 0, duration: .5 });
  }

  /* ---------- Lichterkette (Advent / Weihnachten) ---------- */
  function buildLights(on) {
    if (hasGsap) gsap.killTweensOf(lightsEl.querySelectorAll('*'));
    lightsEl.innerHTML = '';
    if (!on) return;
    const W = innerWidth, swags = Math.max(2, Math.round(W / 190)), seg = W / swags;
    const top = 6, sag = 26;
    let d = `M0 ${top}`;
    for (let i = 0; i < swags; i++) d += ` Q${seg * i + seg / 2} ${top + sag * 2} ${seg * (i + 1)} ${top}`;
    lightsEl.innerHTML = `<svg width="${W}" height="70"><path d="${d}"/></svg>`;
    const colors = ['#ffcf6b', '#ff7a6b', '#7fd0ff', '#9ef0a0', '#ffb3e0'];
    const per = 7;
    for (let i = 0; i < swags; i++) for (let j = 1; j < per; j++) {
      const t = j / per, x = seg * i + seg * t;
      const y = top + sag * 2 * 2 * t * (1 - t); // Quadratische Bézier: y = (1-t)²·top + 2t(1-t)·(top+2·sag) + t²·top
      const b = document.createElement('i');
      const c = colors[(i * per + j) % colors.length];
      b.className = 'bulb';
      b.style.cssText = `left:${x}px;top:${y + 2}px;background:${c};box-shadow:0 0 10px 3px ${c}`;
      lightsEl.appendChild(b);
      if (animate) gsap.to(b, { opacity: .35, duration: R(.6, 1.4), repeat: -1, yoyo: true, ease: 'sine.inOut', delay: R(0, 1.5) });
    }
  }

  /* ---------- Kippen (Parallax) ---------- */
  let tiltActive = false, qx = [];
  function onTilt(e) {
    if (e.gamma == null) return;
    const gx = clamp(e.gamma, -30, 30) / 30, gy = clamp((e.beta ?? 45) - 45, -30, 30) / 30;
    qx.forEach(([fx, fy, k]) => { fx(-gx * k); fy(-gy * k); });
  }
  function enableTilt() {
    if (tiltActive || !animate) return;
    tiltActive = true;
    qx = [['.blobs', 34], ['.stars', 12], ['.skyline', 10], ['.sun', 20]].map(([s, k]) => [
      gsap.quickTo(s, 'x', { duration: .9, ease: 'power3' }), gsap.quickTo(s, 'y', { duration: .9, ease: 'power3' }), k]);
    window.addEventListener('deviceorientation', onTilt);
  }
  function disableTilt() {
    if (!tiltActive) return;
    tiltActive = false;
    window.removeEventListener('deviceorientation', onTilt);
    gsap.to('.blobs, .stars, .skyline, .sun', { x: 0, y: 0, duration: .8 });
  }
  const needsPermission = () => typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  function requestTilt(fromToggle) {
    if (!needsPermission()) { enableTilt(); return; }
    DeviceOrientationEvent.requestPermission().then((r) => {
      if (r === 'granted') enableTilt();
      else if (fromToggle) {
        cfg.tilt = false; saveCfg(); renderSettingsAgain();
        alert('Bewegung wurde nicht erlaubt. Du kannst es später nochmal versuchen.');
      }
    }).catch(() => {});
  }

  /* ---------- Lichtstreif bei Abfahrt ---------- */
  let lastStreak = 0;
  function departure(hue) {
    if (!cfg.streak || !animate || Date.now() - lastStreak < 3500) return;
    lastStreak = Date.now();
    const s = document.createElement('i');
    s.className = 'streak';
    s.style.setProperty('--h', hue);
    s.style.top = R(25, 75) + '%';
    streaks.appendChild(s);
    gsap.fromTo(s, { x: -innerWidth * .7, opacity: 0 }, {
      x: innerWidth * 1.1, opacity: 1, duration: 1.8, ease: 'power2.inOut',
      onComplete: () => gsap.to(s, { opacity: 0, duration: .3, onComplete: () => s.remove() }),
    });
  }

  /* ---------- Alles zusammensetzen ---------- */
  function update() {
    const ph = phase(), wk = weatherKind(), hol = holiday();
    const isSeasonTheme = ['winter', 'spring', 'summer', 'autumn'].includes(theme.id);
    bg.dataset.phase = ph;
    bg.dataset.weather = wk;
    bg.dataset.skyline = cfg.skyline ? '1' : '0';
    bg.dataset.stars = ph === 'night' && !['cloudy', 'rain', 'snow', 'fog', 'storm'].includes(wk) ? '1' : ph === 'dusk' && !wk.match(/rain|snow|fog|storm/) ? 'half' : '0';
    bg.dataset.sun = wk === 'clear' && ['day', 'golden', 'dawn'].includes(ph) ? '1' : '0';
    bg.dataset.rays = cfg.season && theme.id === 'summer' && ['day', 'golden'].includes(ph) && !wk.match(/rain|snow|fog|storm|cloudy/) ? '1' : '0';
    bg.dataset.frost = (cfg.season && theme.id === 'winter') || wk === 'snow' ? '1' : '0';
    bg.dataset.holiday = hol ? Object.keys(HOLIDAYS).find((k) => HOLIDAYS[k] === hol) : '';

    // Partikel: echtes Wetter > Festtag > Jahreszeit
    const precip = wk === 'rain' || wk === 'storm' ? 'rain' : wk === 'snow' ? 'snow' : null;
    startParticles(precip || (hol && hol.fx) || theme.fx);

    buildLightsIfChanged(!!(hol && hol.lights));
    if (hol && hol.fireworks) startLoop('fireworks', .9, 2.6, firework); else stopLoop('fireworks');
    if (wk === 'storm') startLoop('storm', 6, 14, lightning); else stopLoop('storm');
    if (cfg.season && isSeasonTheme && theme.id === 'autumn') startLoop('gust', 12, 22, gust); else stopLoop('gust');
    if (cfg.season && isSeasonTheme && theme.id === 'spring' && ph !== 'night') startLoop('butterfly', 14, 30, butterfly); else stopLoop('butterfly');

    if (cfg.tilt) { if (!tiltActive && !needsPermission()) enableTilt(); }
    else disableTilt();
  }
  let lightsOn = null;
  function buildLightsIfChanged(on) { if (on !== lightsOn) { lightsOn = on; buildLights(on); } }

  async function loadWeather() {
    if (!cfg.weather && !cfg.daytime) return;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&current=weather_code,is_day,temperature_2m&daily=sunrise,sunset&timezone=Europe%2FZurich&forecast_days=1`;
      const j = await (await fetch(url)).json();
      const toH = (s) => { const [h, m] = s.split('T')[1].split(':'); return +h + (+m) / 60; };
      weather = { code: j.current.weather_code, temp: j.current.temperature_2m, sunrise: toH(j.daily.sunrise[0]), sunset: toH(j.daily.sunset[0]) };
    } catch { /* ohne Wetter weiter */ }
    update();
    listeners.forEach((fn) => fn(getWeather()));
  }
  const listeners = [];
  const WEATHER_TEXT = { clear: 'sonnig', cloudy: 'bewölkt', fog: 'Nebel', rain: 'Regen', snow: 'Schnee', storm: 'Gewitter' };
  function getWeather() {
    if (!weather) return null;
    const c = weather.code;
    const kind = c <= 1 ? 'clear' : c <= 3 ? 'cloudy' : c === 45 || c === 48 ? 'fog'
      : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : c >= 95 ? 'storm' : c >= 51 ? 'rain' : 'cloudy';
    return { temp: Math.round(weather.temp), text: WEATHER_TEXT[kind], phase: phase() };
  }

  /* ---------- Schalter im Hintergrund-Menü ---------- */
  const SETTINGS = [
    ['weather', 'Live-Wetter', 'Regen, Schnee, Nebel und Sonne wie gerade in St. Gallen'],
    ['daytime', 'Tageszeit-Licht', 'Morgenrot, Abendrot und Nacht mit Sternen'],
    ['skyline', 'St. Galler Skyline', 'Stadt-Silhouette mit Kathedrale, nachts mit Licht'],
    ['tilt', 'Bewegung beim Kippen', 'Hintergrund bewegt sich mit, wenn du das iPhone neigst'],
    ['holidays', 'Festtage', 'Advent, Weihnachten, Silvester, Ostern und OLMA'],
    ['season', 'Jahreszeiten-Details', 'Frost, Schmetterlinge, Sonnenstrahlen, Windstösse'],
    ['streak', 'Lichtstreif bei Abfahrt', 'Ein Lichtstreif, wenn ein Bus gerade abfährt'],
  ];
  let settingsEl = null;
  function renderSettings(container) {
    settingsEl = container;
    container.innerHTML = '';
    const hol = holiday();
    for (const [key, label, desc] of SETTINGS) {
      let extra = '';
      if (key === 'holidays' && hol) extra = ` · jetzt: ${hol.name}`;
      if (key === 'weather' && weather && cfg.weather) extra = ` · jetzt: ${{ clear: 'sonnig', cloudy: 'bewölkt', fog: 'Nebel', rain: 'Regen', snow: 'Schnee', storm: 'Gewitter' }[weatherKind()] || 'ruhig'}`;
      const row = document.createElement('button');
      row.className = 'fx-row';
      row.setAttribute('role', 'switch');
      row.setAttribute('aria-checked', String(!!cfg[key]));
      row.innerHTML = `<span class="fx-text"><b>${label}</b><small>${desc}${extra}</small></span><span class="switch"></span>`;
      row.addEventListener('click', () => {
        cfg[key] = !cfg[key];
        saveCfg();
        row.setAttribute('aria-checked', String(cfg[key]));
        if (key === 'tilt' && cfg.tilt) requestTilt(true);
        if ((key === 'weather' || key === 'daytime') && cfg[key] && !weather) loadWeather();
        update();
      });
      container.appendChild(row);
    }
  }
  function renderSettingsAgain() { if (settingsEl) renderSettings(settingsEl); }

  /* ---------- Start ---------- */
  buildSkyline();
  buildStars();
  if (animate) {
    gsap.to('.sun', { scale: 1.08, duration: 4, repeat: -1, yoyo: true, ease: 'sine.inOut' });
    gsap.to('.sunrays', { rotation: 360, duration: 160, repeat: -1, ease: 'none' });
    document.querySelectorAll('.fog i').forEach((f, i) => gsap.to(f, { xPercent: i % 2 ? 18 : -18, duration: R(14, 22), repeat: -1, yoyo: true, ease: 'sine.inOut' }));
  }
  // Auf dem iPhone braucht "Kippen" nach jedem Start einmal eine Berührung
  if (cfg.tilt && needsPermission()) document.addEventListener('click', () => requestTilt(false), { once: true });
  let resizeT;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (lightsOn) buildLights(true); }, 300); });
  loadWeather();
  setInterval(update, 60000);
  setInterval(loadWeather, 15 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });

  return {
    setTheme(id, fx) { theme = { id, fx }; update(); },
    departure,
    renderSettings,
    getWeather,
    onWeather(fn) { listeners.push(fn); if (weather) fn(getWeather()); },
  };
})();
