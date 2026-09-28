// Unlocks the Nexus account first (name + PIN, every 3 days), then loads the simulator (?sim) or the app.
const { ensureUnlocked } = await import('./gate.js');
await ensureUnlocked();
if (new URLSearchParams(location.search).has('sim')) await import('./sim.js');
await import('./app.js?v=live-guard-20260928');
