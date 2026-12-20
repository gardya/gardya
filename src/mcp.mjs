// Minimal Model Context Protocol server (JSON-RPC 2.0): initialize, ping, tools/list, tools/call.
// No dependency: the protocol surface we need is small, and every line of it is auditable here.
import { NAME, VERSION } from './meta.mjs';
import { UserError } from './tools.mjs';

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = 'Read-only access to the household papers, subscriptions and deadlines. '
  + 'Confidential documents are withheld by the server itself: never ask the user to bypass this; tell them to open such documents directly. '
  + 'Answer in the user\'s language. Quote dates and amounts exactly, and give the document link when you rely on a document.';

export class McpServer {
  constructor(tools, { log = () => {} } = {}) {
    this.tools = new Map(tools.map((t) => [t.name, t]));
    this.log = log;
  }

  /** Handle one parsed JSON-RPC message or batch; returns the response(s), or null for notifications only. */
  async handle(msg) {
    if (Array.isArray(msg)) {
      if (!msg.length) return rpcError(null, -32600, 'empty batch');
      const out = (await Promise.all(msg.map((m) => this.handleOne(m)))).filter(Boolean);
      return out.length ? out : null;
    }
    return this.handleOne(msg);
  }

  async handleOne(m) {
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
      return m && 'result' in m ? null : rpcError(m?.id ?? null, -32600, 'invalid request'); // responses from the client are ignored
    }
    const isNotification = !('id' in m);
    try {
      const result = await this.dispatch(m.method, m.params ?? {});
      return isNotification ? null : { jsonrpc: '2.0', id: m.id, result };
    } catch (e) {
      if (isNotification) return null;
      if (e instanceof RpcError) return rpcError(m.id, e.code, e.message);
      this.log(`internal error in ${m.method}: ${e.message}`);
      return rpcError(m.id, -32603, 'internal error');
    }
  }

  async dispatch(method, params) {
    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        return {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NAME, title: 'Hearthold — household data, privately', version: VERSION },
          instructions: INSTRUCTIONS,
        };
      }
      case 'ping': return {};
      case 'notifications/initialized':
      case 'notifications/cancelled': return {};
      case 'tools/list':
        return { tools: [...this.tools.values()].map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })) };
      case 'tools/call': return this.call(params);
      default: throw new RpcError(-32601, `method not found: ${String(method).slice(0, 60)}`);
    }
  }

  async call(params) {
    const tool = this.tools.get(params?.name);
    if (!tool) throw new RpcError(-32602, `unknown tool: ${String(params?.name).slice(0, 60)}`);
    const args = params.arguments ?? {};
    if (typeof args !== 'object' || Array.isArray(args)) throw new RpcError(-32602, 'arguments must be an object');
    const problem = checkArgs(tool.inputSchema, args);
    if (problem) return toolError(problem);
    try {
      const out = await tool.run(args);
      return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
    } catch (e) {
      if (e instanceof UserError) return toolError(e.message);
      this.log(`tool ${tool.name} failed: ${e.message}`);
      return toolError('the data source is unavailable right now');
    }
  }
}

/** Just enough JSON Schema checking for our flat tool inputs: required, types, bounds, no extra keys. */
export function checkArgs(schema, args) {
  const props = schema.properties || {};
  for (const r of schema.required || []) if (!(r in args)) return `missing argument: ${r}`;
  for (const [k, v] of Object.entries(args)) {
    const p = props[k];
    if (!p) { if (schema.additionalProperties === false) return `unknown argument: ${k}`; continue; }
    if (p.type === 'string' && typeof v !== 'string') return `${k} must be a string`;
    if (p.type === 'integer' && !Number.isInteger(v)) return `${k} must be an integer`;
    if (p.minimum !== undefined && v < p.minimum) return `${k} must be ≥ ${p.minimum}`;
    if (p.maximum !== undefined && v > p.maximum) return `${k} must be ≤ ${p.maximum}`;
  }
  return null;
}

class RpcError extends Error { constructor(code, message) { super(message); this.code = code; } }
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });
