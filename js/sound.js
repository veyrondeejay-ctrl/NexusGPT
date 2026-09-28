// Trading sounds — the same ones Nexus Deriv Stable v1.1.2 used: a short Web Audio sweep per event
// (placed ≈430 Hz rising, win ≈760 Hz rising, loss 180→120 Hz falling, target = win). No audio files.
let ctx = null;
function sweep(kind) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = ctx || new AC();
  if (ctx.state !== 'running') ctx.resume?.().catch(() => {});
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const f = kind === 'win' || kind === 'target' ? 760 : kind === 'loss' ? 180 : 430;
  osc.frequency.setValueAtTime(f, t);
  osc.frequency.exponentialRampToValueAtTime(kind === 'loss' ? 120 : f * 1.35, t + 0.18);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t); osc.stop(t + 0.25);
}
// Page / tab change: a soft, short "whoosh" — filtered noise sweeping up, very quiet.
function whoosh() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = ctx || new AC();
  if (ctx.state !== 'running') return; // never the first sound before a tap
  const t = ctx.currentTime, dur = 0.22;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(700, t); bp.frequency.exponentialRampToValueAtTime(2600, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(ctx.destination); src.start(t); src.stop(t + dur);
}
// Browsers block audio until the page has been touched. Phones are pickier than computers: iPhones only accept a
// finished tap (touchend / click), not a finger-down, and need a sound actually started during that tap. So every
// kind of interaction tries until the audio is running, and a silent blip is played to wake it. On iPhones the
// "playback" audio session also lets these sounds play when the ring/silent switch is on silent.
if (typeof window !== 'undefined') {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* */ }
  const EVS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
  const unlock = () => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = ctx || new AC();
      if (ctx.state !== 'running') ctx.resume?.();
      const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
    } catch { /* */ }
    setTimeout(() => { if (ctx?.state === 'running') EVS.forEach((e) => window.removeEventListener(e, unlock, true)); }, 0);
  };
  EVS.forEach((e) => window.addEventListener(e, unlock, true));
  // Coming back to the tab (phones suspend audio in the background).
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume?.().catch(() => {}); });
}
export const sounds = {
  enabled: true,
  play(kind) {
    if (!this.enabled) return;
    if (kind === 'nav') { try { whoosh(); } catch { /* */ } return; }
    const map = { buy: 'place', place: 'place', win: 'win', loss: 'loss', target: 'target', stop: 'loss' };
    try { sweep(map[kind] || 'place'); } catch { /* sound must never affect trading */ }
  },
};
