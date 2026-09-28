// Nexus 3D space: a slowly turning Earth at night seen from orbit — silver continents made of points, warm city
// lights, a thin atmosphere, faint trade arcs and a quiet star field.
//
// Options:
//   layout(w, h) → { top, r, fadeFrom }   top = y of the globe's crest, r = radius
//   intro        the planet rises into place when mounted
//   aurora       coloured rim light (green, orange, red, violet) sweeping round behind the planet
//   interactive  points near the pointer are pushed aside and shed dust
// API:
//   g.set({ lift: 0..1 })   scroll journey: the planet grows and the horizon sinks
//   g.set({ color: 0..1 })  0 = white rim light (preloader), 1 = full colour; eases between
//   hold         the planet waits low in the frame (behind the preloader) until g.set({ dolly: true }) swings it up
//   g.destroy()
const DOTS_URL = new URL('../assets/globe-land.bin', import.meta.url).href;
let dotsPromise = null;
const loadDots = () => (dotsPromise ||= fetch(DOTS_URL).then((r) => r.arrayBuffer()).then((b) => {
  const a = new Int16Array(b), n = a.length / 2, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { out[i * 3] = a[i * 2] / 100 * Math.PI / 180; out[i * 3 + 1] = a[i * 2 + 1] / 100 * Math.PI / 180; out[i * 3 + 2] = Math.random(); }
  return out;
}).catch(() => new Float32Array(0)));

const CITIES = [[40.7, -74], [51.5, -0.1], [35.7, 139.7], [1.35, 103.8], [22.3, 114.2], [-1.29, 36.8], [25.2, 55.3], [-33.9, 151.2], [-23.5, -46.6], [50.1, 8.7], [19.1, 72.9], [37.8, -122.4], [48.9, 2.35], [6.5, 3.4], [-26.2, 28.0], [43.7, -79.4]]
  .map(([a, b]) => [a * Math.PI / 180, b * Math.PI / 180]);
// Rim-light colours: green, orange, red, violet.
const AUR = [[52, 211, 153], [255, 159, 67], [255, 77, 109], [167, 139, 250]];
const mixW = (c, k) => [255 + (c[0] - 255) * k, 255 + (c[1] - 255) * k, 255 + (c[2] - 255) * k];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

export function mountGlobe(canvas, opts = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const ctx = canvas.getContext('2d');
  const layout = opts.layout || ((w, h) => ({ top: h * 0.3, r: Math.max(w * 0.62, h * 0.8) }));
  let W = 0, H = 0, dpr = 1, dots = null, raf = 0, alive = true, visible = true;
  let lift = 0, liftT = 0, intro = opts.intro ? 0 : 1, color = opts.aurora ? (opts.color ?? 1) : 0, colorT = color, dolly = opts.hold ? 0 : 1, dollyGo = !opts.hold;
  let px = -9999, py = -9999, pv = 0, lastMove = 0; // pointer and its speed
  const dust = []; // { x, y, vx, vy, life, c }
  const shoots = []; let nextShoot = 1.5 + Math.random() * 3;
  const stars = Array.from({ length: 220 }, () => ({ x: Math.random(), y: Math.random(), s: Math.random() < 0.08 ? 1.6 : Math.random() * 0.9 + 0.3, p: Math.random() * 6.28, v: 0.3 + Math.random() * 1.2 }));
  const arcs = Array.from({ length: 5 }, (_, i) => ({ a: CITIES[i], b: CITIES[(i * 5 + 3) % CITIES.length], t: Math.random(), v: 0.06 + Math.random() * 0.05 }));
  loadDots().then((d) => { dots = d; });

  // Resizing a canvas wipes it: only resize when the size really changed, and draw again in the same frame so the
  // planet never blinks (phones resize the page as the address bar slides away while scrolling).
  let tNow = 0;
  const resize = () => {
    const d = Math.min(1.5, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
    if (w === W && h === H && d === dpr) return;
    dpr = d; W = w; H = h; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (W && dots) try { draw(tNow); } catch { /* next frame draws */ }
  };
  resize();
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(canvas);
  let rect = canvas.getBoundingClientRect(); addEventListener('resize', () => { rect = canvas.getBoundingClientRect(); });
  const onMove = (e) => {
    const r = rect, nx = e.clientX - r.left, ny = e.clientY - r.top, now = performance.now();
    if (px > -9000) pv = Math.min(60, Math.hypot(nx - px, ny - py) / Math.max(8, now - lastMove) * 16);
    px = nx; py = ny; lastMove = now;
  };
  const onLeave = () => { px = py = -9999; };
  if (opts.interactive && !reduce) { addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('pointerleave', onLeave); }

  const t0 = performance.now();
  // Adaptive frame rate: if drawing takes too long on this device, drop to 30 frames a second.
  let cost = 8, skip = false, odd = false, slow = 0;
  const frame = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!visible || document.hidden || !W) return;
    odd = !odd; if (skip && odd) return;
    liftT += (lift - liftT) * 0.08; intro = Math.min(1, intro + 0.01); colorT += (color - colorT) * 0.03; if (dollyGo) dolly = Math.min(1, dolly + 0.007); pv *= 0.92;
    const d0 = performance.now(); tNow = (now - t0) / 1000; draw(tNow); cost = cost * 0.95 + (performance.now() - d0) * 0.05;
    if (!skip && cost > 11 && ++slow > 90) skip = true; // settles once: switching back and forth looks like stutter
  };

  function draw(t) {
    const c = ctx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const L = layout(W, H), ie = 1 - Math.pow(1 - intro, 3), de = 1 - Math.pow(1 - dolly, 4);
    const r = L.r * (1 + liftT * 0.3) * (0.94 + 0.06 * ie) * (0.9 + 0.1 * de), top = L.top + liftT * H * 0.38 + (1 - ie) * H * 0.14 + (1 - de) * H * 0.22;
    const cx = W / 2, cy = top + r;

    // Stars glitter: each one breathes, and now and then a bright one flashes with a little cross of light.
    for (const s of stars) {
      let a = (0.18 + 0.3 * Math.sin(t * s.v + s.p)) * (reduce ? 0.7 : 1);
      const flash = reduce || s.p > 2.2 ? 0 : Math.pow(Math.max(0, Math.sin(t * s.v * 0.37 + s.p * 3)), 80); // about a third of the stars can flash
      a += flash * 0.8;
      if (a <= 0.03) continue;
      const x = s.x * W, y = s.y * H;
      c.fillStyle = `rgba(235,240,255,${Math.min(1, a)})`; c.fillRect(x, y, s.s, s.s);
      if (flash > 0.45) { const k = 2 + flash * 5; c.fillStyle = `rgba(235,240,255,${flash * 0.5})`; c.fillRect(x - k, y + s.s / 2 - 0.4, k * 2 + s.s, 0.8); c.fillRect(x + s.s / 2 - 0.4, y - k, 0.8, k * 2 + s.s); }
    }
    // Shooting stars at random moments, from random places.
    if (!reduce && opts.aurora) {
      if (t > nextShoot) { nextShoot = t + 2.5 + Math.random() * 6; const dir = Math.random() < 0.5 ? -1 : 1, ang = (0.25 + Math.random() * 0.35);
        shoots.push({ x: W * (0.1 + Math.random() * 0.8), y: H * Math.random() * 0.35, vx: Math.cos(ang) * dir, vy: Math.sin(ang), sp: 700 + Math.random() * 600, len: 90 + Math.random() * 160, life: 1, born: t }); }
      for (let i = shoots.length - 1; i >= 0; i--) {
        const m = shoots[i], age = t - m.born, d = age * m.sp, life = 1 - age / 0.9;
        if (life <= 0) { shoots.splice(i, 1); continue; }
        const hx = m.x + m.vx * d, hy = m.y + m.vy * d, tx = hx - m.vx * m.len, ty = hy - m.vy * m.len;
        const g = c.createLinearGradient(hx, hy, tx, ty); g.addColorStop(0, `rgba(255,255,255,${0.9 * life})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        c.strokeStyle = g; c.lineWidth = 1.2; c.beginPath(); c.moveTo(hx, hy); c.lineTo(tx, ty); c.stroke();
      }
    }

    // Rim light: a tight band of colour hugging the limb (white while the page loads), sweeping round it.
    const rimGrad = (alpha) => {
      if (!c.createConicGradient) return `rgba(210,225,255,${alpha})`;
      const g = c.createConicGradient(reduce ? 0 : t * 0.3, cx, cy), n = AUR.length;
      for (let i = 0; i <= n; i++) g.addColorStop(i / n, rgba(mixW(AUR[i % n], colorT), alpha));
      return g;
    };
    if (opts.aurora) {
      c.globalCompositeOperation = 'lighter';
      for (const [w, al] of [[46, 0.05], [24, 0.1], [11, 0.22], [4, 0.5]]) { c.strokeStyle = rimGrad(al); c.lineWidth = w; c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.98, Math.PI * 2.02); c.stroke(); }
      // A bright highlight travels along the rim.
      if (c.createConicGradient && !reduce) {
        const hg = c.createConicGradient(t * 0.55, cx, cy);
        hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.72, 'rgba(255,255,255,0)'); hg.addColorStop(0.75, 'rgba(255,255,255,.55)'); hg.addColorStop(0.78, 'rgba(255,255,255,0)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
        c.strokeStyle = hg; c.lineWidth = 14; c.beginPath(); c.arc(cx, cy, r, Math.PI, Math.PI * 2); c.stroke();
      }
      c.globalCompositeOperation = 'source-over';
    } else {
      const halo = c.createRadialGradient(cx, cy, r * 0.98, cx, cy, r * 1.12);
      halo.addColorStop(0, 'rgba(150,190,255,.16)'); halo.addColorStop(0.35, 'rgba(120,160,240,.05)'); halo.addColorStop(1, 'rgba(120,160,240,0)');
      c.fillStyle = halo; c.beginPath(); c.arc(cx, cy, r * 1.12, 0, Math.PI * 2); c.fill();
    }

    // The night side hides everything behind it, so only a rim of the light shows.
    const body = c.createRadialGradient(cx, top + r * 0.15, r * 0.05, cx, cy, r);
    body.addColorStop(0, '#0b0e14'); body.addColorStop(0.6, '#05070a'); body.addColorStop(1, '#030405');
    c.fillStyle = body; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();

    // Continents as points. A slow band of light washes across them; near the pointer they part and shed dust.
    const rot = (reduce ? 0.6 : t * 0.035) + 1.2 + liftT * 0.8, tilt = 0.36 - liftT * 0.1;
    const ct = Math.cos(tilt), st = Math.sin(tilt), dsz = Math.max(1.3, r / 520);
    const PR = 110, near = px > -9000, spawn = near && !reduce ? Math.min(6, 1 + pv * 0.4) : 0;
    let spawned = 0;
    const LV = 10, paths = new Array(LV), cityPath = new Path2D();
    if (dots) {
      for (let i = 0; i < dots.length; i += 3) {
        const la = dots[i], lo = dots[i + 1] + rot, cl = Math.cos(la);
        const x = cl * Math.sin(lo), y0 = Math.sin(la), z0 = cl * Math.cos(lo);
        const y = y0 * ct - z0 * st, z = y0 * st + z0 * ct;
        if (z <= 0.03) continue;
        let sx = cx + x * r, sy = cy - y * r;
        if (sy > H + 4 || sx < -4 || sx > W + 4 || sy < -4) continue;
        const rnd = dots[i + 2];
        const band = reduce ? 0 : Math.pow(Math.max(0, Math.sin(dots[i + 1] * 3 + la * 2 - t * 0.9)), 18); // travelling shimmer
        const tw = reduce ? 1 : 0.85 + 0.15 * Math.sin(t * 1.6 + rnd * 30);
        let a = (0.22 + 0.5 * Math.pow(1 - z, 0.6) + 0.12 * z) * tw * Math.min(1, z * 6) + band * 0.45;
        let s = dsz * (0.75 + 0.45 * z);
        if (near) {
          const dx = sx - px, dy = sy - py, d2 = dx * dx + dy * dy;
          if (d2 < PR * PR) {
            const d = Math.sqrt(d2) || 1, f = Math.pow(1 - d / PR, 2);
            sx += (dx / d) * f * 22; sy += (dy / d) * f * 22; a = Math.min(1, a + f * 0.6); s *= 1 + f * 0.6;
            if (spawned < spawn && Math.random() < f * 0.08) {
              spawned++;
              if (dust.length < 500) dust.push({ x: sx, y: sy, vx: (dx / d) * (0.4 + Math.random() * 1.2) + (Math.random() - 0.5) * 0.6, vy: (dy / d) * (0.4 + Math.random() * 1.2) - Math.random() * 0.5, life: 1, c: rnd > 0.965 ? 1 : 0 });
            }
          }
        }
        if (rnd > 0.965) { const k = s * 1.3; cityPath.rect(sx - k / 2, sy - k / 2, k, k); continue; }
        const lv = Math.min(LV - 1, (Math.min(1, a) * LV) | 0); (paths[lv] ||= new Path2D()).rect(sx - s / 2, sy - s / 2, s, s);
      }
    }
    for (let k = 0; k < LV; k++) if (paths[k]) { c.fillStyle = `rgba(205,216,234,${((k + 0.5) / LV).toFixed(2)})`; c.fill(paths[k]); }
    c.fillStyle = 'rgba(255,222,170,.95)'; c.fill(cityPath);
    // Dust: specks drift away from the pointer, slow down and fade.
    for (let i = dust.length - 1; i >= 0; i--) {
      const p = dust[i]; p.x += p.vx; p.y += p.vy; p.vx *= 0.97; p.vy = p.vy * 0.97 - 0.01; p.life -= 0.012;
      if (p.life <= 0) { dust.splice(i, 1); continue; }
      c.fillStyle = p.c ? `rgba(255,222,170,${p.life * 0.9})` : `rgba(225,232,245,${p.life * 0.8})`;
      const k = 0.6 + p.life * 1.2; c.fillRect(p.x - k / 2, p.y - k / 2, k, k);
    }

    // Trade arcs between financial centres.
    const proj = (la, lo) => { const cl = Math.cos(la), l2 = lo + rot; const x = cl * Math.sin(l2), y0 = Math.sin(la), z0 = cl * Math.cos(l2); return [x, y0 * ct - z0 * st, y0 * st + z0 * ct]; };
    const bez = (u, a, h, b) => (1 - u) * (1 - u) * a + 2 * (1 - u) * u * h + u * u * b;
    for (const a of arcs) {
      a.t += reduce ? 0 : a.v / 60;
      if (a.t > 1.5) { a.t = 0; a.a = CITIES[(Math.random() * CITIES.length) | 0]; do { a.b = CITIES[(Math.random() * CITIES.length) | 0]; } while (a.b === a.a); }
      const A = proj(a.a[0], a.a[1]), B = proj(a.b[0], a.b[1]);
      if (A[2] < 0.12 || B[2] < 0.12) continue;
      const ax = cx + A[0] * r, ay = cy - A[1] * r, bx = cx + B[0] * r, by = cy - B[1] * r;
      const d = Math.hypot(bx - ax, by - ay), hx = (ax + bx) / 2, hy = (ay + by) / 2 - d * 0.42;
      const k = Math.min(1, a.t), fade = 1 - Math.max(0, a.t - 1) * 2;
      c.strokeStyle = `rgba(210,225,255,${0.28 * fade})`; c.lineWidth = 0.8; c.beginPath(); c.moveTo(ax, ay);
      for (let j = 1; j <= 28 * k; j++) { const u = j / 28; c.lineTo(bez(u, ax, hx, bx), bez(u, ay, hy, by)); }
      c.stroke();
      if (a.t < 1) {
        const qx = bez(k, ax, hx, bx), qy = bez(k, ay, hy, by), g = c.createRadialGradient(qx, qy, 0, qx, qy, 6);
        g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(qx - 6, qy - 6, 12, 12);
      }
      c.fillStyle = `rgba(255,236,200,${0.8 * fade})`; c.fillRect(ax - 1.5, ay - 1.5, 3, 3); c.fillRect(bx - 1.5, by - 1.5, 3, 3);
    }

    // The limb: a crisp line of atmosphere, in the rim light's colours when it is on.
    let lg;
    if (opts.aurora) lg = rimGrad(0.95);
    else {
      lg = c.createLinearGradient(cx - r, 0, cx + r, 0);
      lg.addColorStop(0, 'rgba(160,195,255,0)'); lg.addColorStop(0.25, 'rgba(170,205,255,.5)'); lg.addColorStop(0.5, 'rgba(235,242,255,.95)'); lg.addColorStop(0.75, 'rgba(170,205,255,.5)'); lg.addColorStop(1, 'rgba(160,195,255,0)');
    }
    c.strokeStyle = lg;
    c.globalAlpha = 0.3; c.lineWidth = 5; c.beginPath(); c.arc(cx, cy, r + 1, Math.PI, Math.PI * 2); c.stroke();
    c.globalAlpha = 0.9; c.lineWidth = 1.4; c.beginPath(); c.arc(cx, cy, r, Math.PI, Math.PI * 2); c.stroke();
    c.globalAlpha = 1;

    const fb = L.fadeFrom ?? H * 0.7, fade = c.createLinearGradient(0, fb, 0, H);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,.92)');
    c.fillStyle = fade; c.fillRect(0, fb, W, H - fb);
  }

  if (reduce) { const once = () => { if (!alive) return; if (dots) draw(0); else setTimeout(once, 80); }; once(); addEventListener('resize', () => draw(0)); }
  else raf = requestAnimationFrame(frame);

  return {
    set(o) {
      if ('lift' in o) lift = Math.max(0, Math.min(1, o.lift));
      if ('color' in o) color = Math.max(0, Math.min(1, o.color));
      if (o.dolly) { dollyGo = true; if (reduce) dolly = 1; }
      if (reduce && dots) { colorT = color; draw(0); }
    },
    destroy() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); removeEventListener('pointermove', onMove); document.removeEventListener('pointerleave', onLeave); },
  };
}
