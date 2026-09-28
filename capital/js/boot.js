const { ensureUnlocked } = await import('/js/gate.js');
await ensureUnlocked();
if (new URLSearchParams(location.search).has('sim')) await import('./sim.js');
await import('./app.js?v=live-guard-20260928');
