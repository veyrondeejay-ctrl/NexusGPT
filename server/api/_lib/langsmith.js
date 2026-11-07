// LangSmith tracing over its REST API (POST /runs → PATCH /runs/{id}). Never blocks trading:
// every call has a short time limit and failures are swallowed.
import crypto from 'node:crypto';

export const tracingOn = () => !!process.env.LANGSMITH_API_KEY && process.env.LANGSMITH_TRACING !== 'false';

async function send(method, path, body) {
  const endpoint = (process.env.LANGSMITH_ENDPOINT || 'https://api.smith.langchain.com').replace(/\/$/, '');
  try {
    await fetch(`${endpoint}${path}`, { method, headers: { 'x-api-key': process.env.LANGSMITH_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) });
  } catch { /* tracing must never break trading */ }
}

// Records one LLM call (OpenAI-style messages in, completion out) in the configured project.
export async function traceLLM({ name, messages, output, error, start, end, metadata = {}, tags = [] }) {
  if (!tracingOn()) return null;
  const id = crypto.randomUUID();
  await send('POST', '/runs', {
    id, name, run_type: 'llm', inputs: { messages }, start_time: new Date(start).toISOString(),
    session_name: process.env.LANGSMITH_PROJECT || 'nexus', tags: ['nexus', ...tags], extra: { metadata },
  });
  await send('PATCH', `/runs/${id}`, { outputs: output || {}, error: error || undefined, end_time: new Date(end).toISOString() });
  return id;
}
