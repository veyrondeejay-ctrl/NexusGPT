// Mobile display wake lock. It keeps the screen awake only while this page is visible;
// the OS/browser may still release it, so the control reports the actual state.
export const mobileLiveGuard = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-width: 1100px)').matches;

export function mountLiveGuard({ platform, keep, get, set, subscribe }) {
  if (!mobileLiveGuard()) return null;
  const key = `nexus.liveguard.${platform}`;
  const read = () => { try { return localStorage.getItem(key) !== '0'; } catch { return true; } };
  const write = (v) => { try { localStorage.setItem(key, v ? '1' : '0'); } catch { /* private browsing */ } };
  let wanted = get ? !!get() : read();
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'nx-live-guard';
  document.body.append(button);
  const draw = () => {
    const held = !!(keep.wakeLock && !keep.wakeLock.released);
    const state = !keep.wakeSupported ? 'unavailable' : !wanted ? 'off' : held ? 'on' : 'waiting';
    button.dataset.state = state;
    button.textContent = state === 'on' ? 'Live Guard · On' : state === 'waiting' ? 'Live Guard · Tap to enable' : state === 'unavailable' ? 'Live Guard · Unavailable' : 'Live Guard · Off';
    button.setAttribute('aria-pressed', String(wanted));
    button.title = state === 'on' ? 'Screen stays awake while Nexus is visible. Tap to turn off.' : state === 'waiting' ? 'Tap to request the screen wake lock again.' : state === 'unavailable' ? 'This browser does not support screen wake lock.' : 'Tap to keep the screen awake while Nexus is visible.';
  };
  const apply = async (v) => { wanted = !!v; await keep.setKeepAwake(wanted); draw(); };
  keep.on('wake', draw);
  if (subscribe) subscribe(apply);
  button.addEventListener('click', () => {
    if (wanted && !keep.wakeLock) { apply(true); return; }
    const next = !wanted; write(next);
    if (set) set(next); else apply(next);
  });
  // Some mobile browsers require a gesture before granting the first wake lock.
  const retry = (event) => { if (event.target.closest?.('.nx-live-guard')) return; if (wanted && keep.wakeSupported && !keep.wakeLock && !document.hidden) apply(true); };
  document.addEventListener('pointerdown', retry, { passive: true });
  apply(wanted);
  return button;
}
