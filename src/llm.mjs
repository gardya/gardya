// Client for any OpenAI-compatible chat API (Mistral, Ollama, LiteLLM, vLLM, OpenAI…), with fetch only.
// Hearthold imposes no model and no provider: llm.url and llm.model are always given by the user.
import { readJson } from './privacy.mjs';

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
export class LlmRefused extends Error { free = true; }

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
    this.limit = 'max_tokens'; // the recent models of OpenAI want max_completion_tokens, and no temperature
    this.temperature = true;
  }

  /** The provider refused a parameter (HTTP 400, nothing billed) and named it: say the same in its own words from now on. */
  adapt(why) {
    if (this.limit === 'max_tokens' && why.includes('max_completion_tokens')) { this.limit = 'max_completion_tokens'; return true; }
    if (this.temperature && /temperature/.test(why)) { this.temperature = false; return true; }
    return false;
  }

  /** One request, tried again once (unless `once`) after a time-out, a network error or a 5xx. Returns { status: 400 } or { answer }.
   *  An error with `free: true` cost nothing: refused, or never received. */
  async post(body, { once = false } = {}) {
    let retried = once;
    for (;;) {
      let r;
      try {
        r = await this.fetch(this.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeout),
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.key ? { Authorization: 'Bearer ' + this.key } : {}) }, body: JSON.stringify(body) });
      } catch (e) {
        if (!retried) { retried = true; continue; }
        throw Object.assign(new Error(`model unreachable: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`), { free: ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH'].includes(e.cause?.code) });
      }
      if ([401, 403, 429].includes(r.status)) {
        throw new LlmRefused(r.status === 429 ? 'the model provider says the quota or the rate limit is reached (HTTP 429): stopped, nothing retried'
          : `the model provider refused the key (HTTP ${r.status}): check HEARTHOLD_LLM_KEY and its rights; stopped, nothing retried`);
      }
      if (r.status === 400) return { status: 400, why: (await r.text().catch(() => '')).slice(0, 2000) }; // read here, never shown: it may repeat the question
      if (r.status >= 500) { if (!retried) { retried = true; continue; } throw new Error(`model provider error (HTTP ${r.status})`); }
      if (!r.ok) throw new Error(`model provider: HTTP ${r.status}`);
      const j = await readJson(r, 'model provider'), u = j?.usage;
      return { answer: j?.choices?.[0]?.message ?? {}, usage: u && Number.isFinite(u.prompt_tokens) ? { input: u.prompt_tokens, output: u.completion_tokens || 0 } : null };
    }
  }

  /** One chat completion that must answer a JSON object. Returns { json, usage: { input, output } | null }. */
  async complete(messages, { max_tokens = 300 } = {}) {
    for (;;) {
      const r = await this.post({ model: this.model, messages, ...(this.temperature ? { temperature: 0 } : {}), [this.limit]: max_tokens, ...(this.jsonMode ? { response_format: { type: 'json_object' } } : {}) });
      if (r.status === 400 && this.adapt(r.why)) continue;
      if (r.status === 400 && this.jsonMode) { this.jsonMode = false; continue; } // provider without response_format
      if (r.status) throw new Error(`model provider: HTTP ${r.status}`);
      return { json: parseJson(r.answer.content ?? ''), usage: r.usage };
    }
  }

  /** One turn of a conversation with tools, never sent twice: a late answer may be billed. Returns { text, calls, usage }. */
  async chat(messages, tools = [], { max_tokens = 1500 } = {}) {
    const ask = () => this.post({ model: this.model, messages, [this.limit]: max_tokens, ...(tools.length ? { tools } : {}) }, { once: true });
    let r = await ask();
    if (r.status && this.adapt(r.why)) r = await ask();
    if (r.status) throw Object.assign(new Error(`model provider: HTTP ${r.status} (does this model accept tools?)`), { free: true });
    const calls = Array.isArray(r.answer.tool_calls) ? r.answer.tool_calls.filter((c) => c?.id && c.function?.name).map((c) => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments } })) : [];
    return { text: typeof r.answer.content === 'string' ? r.answer.content.trim() : '', calls, usage: r.usage };
  }
}

/** The JSON object of an answer, or null. Tolerates a ```json fence around it. */
export function parseJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** Rough token count for estimates (about 4 characters per token). */
export const estimateTokens = (s) => Math.ceil(String(s).length / 4);
