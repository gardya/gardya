// Audit log: one JSON line per tool call, saying what the AI asked and which documents it was shown or refused.
// It never stores document content, only ids, and the query is masked with the privacy rules.
import fs from 'node:fs';

export class Audit {
  constructor(file, policy) {
    this.file = file || null;
    this.policy = policy;
  }

  record({ tool, args, shown = [], withheld = [], error = null, client = null }) {
    const entry = {
      at: new Date().toISOString(),
      tool,
      args: maskArgs(args, this.policy),
      shown,
      withheld,
      ...(error ? { error } : {}),
      ...(client ? { client } : {}),
    };
    if (this.file) fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 });
    return entry;
  }

  /** The same log, with every entry marked with who called (a member id, or « household »). */
  forClient(client) {
    return { record: (e) => this.record({ ...e, client }), tail: (n) => this.tail(n) };
  }

  /** Last n entries, newest last. */
  tail(n = 20) {
    if (!this.file || !fs.existsSync(this.file)) return [];
    const lines = fs.readFileSync(this.file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-n).map((l) => { try { return JSON.parse(l); } catch { return { unreadable: true }; } });
  }
}

function maskArgs(args, policy) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) out[k] = typeof v === 'string' ? policy.redact(v, 300) : v;
  return out;
}
