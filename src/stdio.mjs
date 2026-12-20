// stdio transport: newline-delimited JSON-RPC on stdin/stdout. Logs go to stderr only.
import readline from 'node:readline';

export function serveStdio(server, { input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const write = (o) => output.write(JSON.stringify(o) + '\n');
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    if (line.length > 1024 * 1024) return write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'message too large' } });
    let msg;
    try { msg = JSON.parse(line); } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
    const out = await server.handle(msg);
    if (out !== null) write(out);
  });
  return rl;
}
