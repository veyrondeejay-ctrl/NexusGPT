// What a signed-in person may see. Admin PINs see everything. User PINs see Nexus as a product: the AIs are
// "AI 1 (Fast)" and "AI 2 (Optimized)", and explanations of how Nexus finds and picks trades don't exist for them.
// The simulators (no PIN) count as admin.
export const isAdmin = () => (window.nexusAccount ? !!window.nexusAccount.admin : true);

const NAMES = [
  [/Gemini AI/g, 'AI 3'], [/\bGemini\b/g, 'AI 3'], [/gemini-2\.5-flash/g, 'AI 3'],
  [/Jev \+ Groq/g, 'AI 1 + AI 2'], [/Jev & Groq/g, 'AI 1 & AI 2'], [/Jev AI/g, 'AI 1'], [/Groq AI/g, 'AI 2'],
  [/\bJev\b/g, 'AI 1'], [/\bGroq\b/g, 'AI 2'],
  [/\bTypeSafe\b/g, 'Fast'], [/\bgpt-oss(?:-\d+b)?\b/g, 'Optimized'],
  [/\b(?:OpenRouter|Vercel AI Gateway|AI Gateway|LangSmith|openai\/[\w.-]+|qwen\/[\w.-]+)\b/g, 'AI service'],
];
export const scrub = (s) => (isAdmin() || s == null ? s : NAMES.reduce((a, [re, r]) => a.replace(re, r), String(s)));

// Same, for text already in the page (a freshly mounted page, a dialog).
export function scrubDom(root) {
  if (isAdmin() || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const t = scrub(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
  root.querySelectorAll?.('[title],[aria-label],option').forEach((el) => {
    for (const a of ['title', 'aria-label']) if (el.hasAttribute(a)) el.setAttribute(a, scrub(el.getAttribute(a)));
  });
}

export function applyRole() { document.documentElement.classList.toggle('role-user', !isAdmin()); }
