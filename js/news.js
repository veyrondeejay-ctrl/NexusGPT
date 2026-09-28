// Home page → Market news: the digest Groq writes every 4 hours from free news feeds (api/_lib/news.js), this week's
// high-impact economic events, the latest headlines by market, and local weather (Open-Meteo, free, no key) once the
// visitor allows their location.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const until = (t) => { const m = Math.max(0, Math.round((t - Date.now()) / 60e3)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const SEC = { forex: ['Forex', 'eurusd'], crypto: ['Crypto', 'btc'], indices: ['Indices & stocks', 'us500'], commodities: ['Commodities', 'gold'] };
const CAT = { all: 'All', forex: 'Forex', crypto: 'Crypto', markets: 'Stocks & indices', commodities: 'Commodities', world: 'World' };
const MOOD = { 'risk-on': 'Risk-on', 'risk-off': 'Risk-off', mixed: 'Mixed', calm: 'Calm' };
const FLAG = { USD: 'us500', EUR: 'eu50', GBP: 'uk100', JPY: 'jp225', CHF: 'ch20', AUD: 'au200', CAD: 'usdcad', NZD: 'nzdusd', CNY: 'cn50' };

export function mountNews(root) {
  if (!root) return;
  let data = null, cat = 'all';
  const body = root.querySelector('.nw-body'), loading = body.innerHTML;
  const icon = (k) => (k ? `<i class="nw-ic" style="background-image:url(/assets/markets/${k}.webp)"></i>` : '');
  const refs = (p) => (p.refs || []).map((n) => data.items.find((x) => x.n === n)).filter(Boolean)
    .map((x) => `<a class="nw-ref" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" title="${esc(x.title)}">${esc(x.src)}</a>`).join('');
  function draw() {
    if (!data) return;
    const d = data.digest, items = data.items || [];
    const top = d ? `<div class="nw-lead"><div class="nw-kick">TODAY'S PICTURE</div><h4>${esc(d.headline)}</h4><p>${esc(d.summary)}</p>${d.watch?.length ? `<div class="nw-watch"><b>Watch next</b>${d.watch.map((w) => `<span>${esc(w)}</span>`).join('')}</div>` : ''}</div>`
      : `<div class="nw-lead"><div class="nw-kick">LATEST HEADLINES</div><h4>${items.length ? 'The market digest is on its way' : 'News is warming up'}</h4><p>${items.length ? 'Nexus writes a digest every 4 hours. Until the next one, here are the newest headlines by market.' : 'The first headlines arrive in a few minutes.'}</p></div>`;
    const secs = d ? `<div class="nw-grid">${d.sections.map((s) => `<article class="nw-card"><div class="nw-hd">${icon(SEC[s.key]?.[1])}<div><b>${esc(SEC[s.key]?.[0] || s.key)}</b><small>${esc(s.title)}</small></div><span class="nw-mood ${esc(s.mood)}">${esc(MOOD[s.mood] || s.mood)}</span></div>
      <ul>${s.points.map((p) => `<li>${esc(p.text)}<span class="nw-refs">${refs(p)}</span></li>`).join('')}</ul></article>`).join('')}</div>` : '';
    const ev = (data.events || []).filter((e) => e.t > Date.now() - 3 * 3600e3).slice(0, 8);
    const evHtml = ev.length ? `<div class="nw-cal"><div class="nw-kick">HIGH-IMPACT EVENTS</div>${ev.map((e) => `<div class="nw-ev ${e.t < Date.now() ? 'past' : ''}">${icon(FLAG[e.country])}<span class="t">${new Date(e.t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span><span class="c">${esc(e.country)}</span><span class="n">${esc(e.title)}</span><span class="f">${e.actual ? `Actual <b>${esc(e.actual)}</b>` : e.forecast ? `Fcst ${esc(e.forecast)}` : ''}${e.previous ? ` · Prev ${esc(e.previous)}` : ''}</span></div>`).join('')}</div>` : '';
    const cats = ['all', ...Object.keys(CAT).filter((k) => k !== 'all' && items.some((x) => x.cat === k))];
    const list = items.filter((x) => cat === 'all' || x.cat === cat).slice(0, 18);
    const heads = `<div class="nw-heads"><div class="nw-tabs">${cats.map((k) => `<button type="button" data-cat="${k}" class="${k === cat ? 'on' : ''}">${CAT[k]}</button>`).join('')}</div>
      ${list.map((x) => `<a class="nw-item" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer"><span class="src">${esc(x.src)}${x.t ? ` · ${ago(x.t)}` : ''}</span><b>${esc(x.title)}</b></a>`).join('') || '<div class="nw-empty">No headlines yet.</div>'}</div>`;
    body.innerHTML = `${top}${secs}<div class="nw-row">${heads}${evHtml}</div>`;
    const st = root.querySelector('.nw-stamp');
    if (st) st.textContent = data.at ? `Updated ${ago(data.at)} · next in ${until(Math.max(Date.now(), data.next || data.at + 4 * 3600e3))}` : '';
  }
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { cat = b.dataset.cat; draw(); } });
  root.addEventListener('click', (e) => { if (e.target.closest('[data-news-retry]')) load(); });
  async function load() {
    if (!data) body.innerHTML = loading;
    try {
      const r = await fetch('/api/news', { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`News unavailable (${r.status})`);
      data = await r.json(); draw();
    } catch {
      if (!data) body.innerHTML = '<div class="nw-error" role="status"><strong>News could not load right now.</strong><p>Check your connection and try again. Nexus will also retry automatically.</p><button class="nw-retry" data-news-retry type="button">Try again</button></div>';
    }
  }
  load(); setInterval(load, 10 * 60e3); setInterval(() => data && draw(), 60e3);
  mountWeather(root.querySelector('.nw-wx'));
}

// ---- Weather (Open-Meteo + BigDataCloud reverse geocoding; both free, no key; only after the visitor allows location)
const WX = { 0: ['Clear', '☀️', '🌙'], 1: ['Mostly clear', '🌤️', '🌙'], 2: ['Partly cloudy', '⛅', '☁️'], 3: ['Cloudy', '☁️', '☁️'], 45: ['Fog', '🌫️'], 48: ['Fog', '🌫️'], 51: ['Drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Drizzle', '🌦️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'], 71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Showers', '🌦️'], 81: ['Showers', '🌧️'], 82: ['Heavy showers', '⛈️'], 85: ['Snow showers', '🌨️'], 86: ['Snow showers', '🌨️'], 95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm', '⛈️'], 99: ['Thunderstorm', '⛈️'] };
const WKEY = 'nexus.wx';
export function mountWeather(el) {
  if (!el) return;
  // °C everywhere except where °F is the norm (decided by the location's country, not the phone's language);
  // tapping the temperature switches and remembers the choice.
  const UKEY = 'nexus.wx.unit';
  let pref = null; try { pref = localStorage.getItem(UKEY); } catch { /* */ }
  const unitFor = (w) => pref || (['US', 'LR', 'MM', 'BS', 'KY', 'PW', 'FM', 'MH'].includes(w?.cc) ? 'F' : 'C');
  let unit = 'C';
  const deg = (c) => (unit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
  const ask = (msg = '') => { el.innerHTML = `<button type="button" class="nw-wxbtn"><span>🌤️</span>Show my weather</button>${msg ? `<small>${esc(msg)}</small>` : ''}`; el.querySelector('button').onclick = locate; };
  let last = null;
  const show = (w) => {
    last = w; unit = unitFor(w);
    const k = WX[w.code] || ['—', '🌡️'], ico = !w.day && k[2] ? k[2] : k[1];
    el.innerHTML = `<div class="nw-wxcard" title="Weather by Open-Meteo"><span class="e">${ico}</span><div><b role="button" tabindex="0" title="Switch °C / °F" style="cursor:pointer">${deg(w.temp)}</b><small>${esc(k[0])}${w.place ? ` · ${esc(w.place)}` : ''}</small></div><div class="x"><small>Feels ${deg(w.feels)}</small><small>H ${deg(w.hi)} · L ${deg(w.lo)}</small><small>💧${w.hum}% · 💨${Math.round(w.wind)} km/h</small></div></div>`;
  };
  async function fetchWx(lat, lon) {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
    const j = await (await fetch(u)).json(); const c = j.current || {};
    let place = '', cc = '';
    try { const g = await (await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`)).json(); place = g.city || g.locality || g.principalSubdivision || ''; cc = g.countryCode || ''; } catch { /* no name — fine */ }
    const w = { temp: c.temperature_2m, feels: c.apparent_temperature, hum: c.relative_humidity_2m, code: c.weather_code, wind: c.wind_speed_10m, day: c.is_day === 1, hi: j.daily?.temperature_2m_max?.[0], lo: j.daily?.temperature_2m_min?.[0], place, cc, at: Date.now(), lat, lon };
    try { sessionStorage.setItem(WKEY, JSON.stringify(w)); } catch { /* */ }
    show(w);
  }
  function locate() {
    if (!navigator.geolocation) return ask('Location isn’t available in this browser.');
    el.innerHTML = '<div class="nw-wxcard"><span class="e">📍</span><div><small>Finding your weather…</small></div></div>';
    navigator.geolocation.getCurrentPosition((p) => fetchWx(p.coords.latitude, p.coords.longitude).catch(() => ask('Weather is unavailable right now.')),
      (e) => ask(e.code === 1 ? 'Location is off — allow it in your browser to see your weather.' : 'Couldn’t find your location.'), { maximumAge: 20 * 60e3, timeout: 12000 });
  }
  el.addEventListener('click', (e) => { if (!e.target.closest('.nw-wxcard b') || !last) return; pref = unit === 'C' ? 'F' : 'C'; try { localStorage.setItem(UKEY, pref); } catch { /* */ } show(last); });
  let cached = null; try { cached = JSON.parse(sessionStorage.getItem(WKEY) || 'null'); } catch { /* */ }
  if (cached && Date.now() - cached.at < 20 * 60e3) show(cached);
  // Only ask for location when the visitor has already allowed it, or taps the button.
  (navigator.permissions?.query({ name: 'geolocation' }) || Promise.reject()).then((st) => { if (st.state === 'granted') { if (!cached) locate(); } else if (!cached) ask(st.state === 'denied' ? 'Location is blocked for this site.' : ''); })
    .catch(() => { if (!cached) ask(); });
  setInterval(() => { if (cached || el.querySelector('.nw-wxcard b')) { try { const c = JSON.parse(sessionStorage.getItem(WKEY) || 'null'); if (c && Date.now() - c.at > 20 * 60e3) fetchWx(c.lat, c.lon).catch(() => {}); } catch { /* */ } } }, 5 * 60e3);
}
