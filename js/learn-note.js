// Words for the 'learning mode changed' notification. Admins see why and what changes; users see what Nexus is doing,
// without how it works.
import { isAdmin, scrub } from './role.js';
const NAME = { normal: 'steady', careful: 'careful', defensive: 'defensive' };
export function learningNote({ mode, from, why }) {
  const better = (mode === 'normal') || (mode === 'careful' && from === 'defensive');
  const kind = better ? 'win' : 'warn';
  if (isAdmin()) {
    const text = mode === 'normal' ? `Learning · steady — ${why || 'record recovered'}; normal trading resumes`
      : `Learning · ${NAME[mode]} — ${why}; the AIs only take ${mode === 'defensive' ? 'their highest-probability' : 'higher-probability'} trades until it recovers`;
    return { text: scrub(text), kind };
  }
  const text = mode === 'normal' ? 'Nexus is back to normal trading'
    : mode === 'careful' ? 'Nexus is being more selective for a while' : 'Nexus is only taking its strongest setups for now';
  return { text, kind };
}
