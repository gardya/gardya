// Client for any OpenAI-compatible chat API (Mistral, Ollama, LiteLLM, vLLM, OpenAI…), with fetch only.
// Hearthold imposes no model and no provider: llm.url and llm.model are always given by the user.

/** Is a host on this machine or on a private network? Single-label names (Docker services: « ollama ») count as local. */
export function isLocalHost(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h === '::1') return true;
  if (!h.includes('.') && !h.includes(':')) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return /^f[cd][0-9a-f]{2}:/.test(h); // IPv6 unique local addresses
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Check llm.url: returns { url, warning }. A key is never sent in clear text outside the local network. */
export function checkLlmUrl(raw, { hasKey = false } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('llm.url: invalid URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('llm.url: http or https only');
  if (u.username || u.password) throw new Error('llm.url: put the key in HEARTHOLD_LLM_KEY, not in the URL');
  const local = isLocalHost(u.hostname);
  if (u.protocol === 'http:' && !local && hasKey) throw new Error('llm.url: refusing to send the API key over plain http to a remote host; use https');
  const warning = u.protocol === 'http:' && !local ? `llm.url is plain http to a remote host: document excerpts would travel unencrypted` : null;
  let path = u.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return { url: u.origin + path, warning };
}

/** The provider said no: wrong key, no rights, or quota. Never retried. */
export class LlmRefused extends Error {}

export class Llm {
  constructor({ url, model, key = '', timeout_s = 30, demo = false }, fetchImpl = fetch) {
    if (demo) throw new Error('demo mode never calls a model'); // enforced here, not only by the caller
    if (!model || typeof model !== 'string') throw new Error('llm.model: required (Hearthold imposes no default model)');
    this.url = checkLlmUrl(url, { hasKey: !!key }).url;
    this.model = model;
    this.key = key;
    this.timeout = timeout_s * 1000;
    this.fetch = fetchImpl;
    this.jsonMode = true;
  }

  /** One chat completion that must answer a JSON object. Returns { json, usage: { input, output } | null }. */
  async complete(messages, { max_tokens = 300 } = {}) {
    let retried = false;
    for (;;) {
      let r;
      try {
        const body = { model: this.model, messages, temperature: 0, max_tokens, ...(this.jsonMode ? { response_format: { type: 'json_object' } } : {}) };
        r = await this.fetch(this.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeout),
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.key ? { Authorization: 'Bearer ' + this.key } : {}) }, body: JSON.stringify(body) });
      } catch (e) {
        if (!retried) { retried = true; continue; } // time-out or network error: one more try
        throw new Error(`model unreachable: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
      }
      if ([401, 403, 429].includes(r.status)) {
        throw new LlmRefused(r.status === 429 ? 'the model provider says the quota or the rate limit is reached (HTTP 429): stopped, nothing retried'
          : `the model provider refused the key (HTTP ${r.status}): check HEARTHOLD_LLM_KEY and its rights; stopped, nothing retried`);
      }
      if (r.status === 400 && this.jsonMode) { this.jsonMode = false; continue; } // provider without response_format
      if (r.status >= 500) { if (!retried) { retried = true; continue; } throw new Error(`model provider error (HTTP ${r.status})`); }
      if (!r.ok) throw new Error(`model provider: HTTP ${r.status}`);
      const j = await r.json();
      const text = j?.choices?.[0]?.message?.content ?? '';
      const u = j?.usage;
      return { json: parseJson(text), usage: u && Number.isFinite(u.prompt_tokens) ? { input: u.prompt_tokens, output: u.completion_tokens || 0 } : null };
    }
  }
}

/** The JSON object of an answer, or null. Tolerates a ```json fence around it. */
export function parseJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** Rough token count for estimates (about 4 characters per token). */
export const estimateTokens = (s) => Math.ceil(String(s).length / 4);
