# Connecting an AI assistant

[Version française](clients.md)

## With the box

What the assistant reads goes to its provider (Anthropic for Claude), after Hearthold has sorted it: the papers it withholds do not leave ([privacy rules](confidentialite.en.md)). To keep everything at home, see [Which model?](#which-model)

### Claude Desktop (Windows, macOS)

The computer must be on the home network. There is no Docker and no certificate to install.

1. On the computer, open the home page of the box and download **Claude Desktop** (`hearthold.mcpb`).
2. Double-click the file. If it does not open: in Claude Desktop, Settings → Extensions → Advanced settings → Install Extension.
3. Paste the token. On the box, `sudo box secrets share hearthold` shows it on a page for 5 minutes, with a button to copy it.

Then ask: "What is due this month?"

The file holds the address and the public certificate of this box, never the token. It sends the token to that address only. If the address of the box changes, `sudo box setup` prepares a new file: download it again.

| Message | What to do |
|---|---|
| `token refused` | Copy the token again |
| `the box cannot be reached` | Come back to the home network, or turn the box on |
| `the certificate is not the one of this box` | Download the file again from the home page |

### Claude on a phone or in the browser

**Not possible with a box that stays at home.** The connectors of claude.ai, including those added in Claude Desktop, start from Anthropic's servers: the box would have to be open to the whole Internet. We advise against it.

### Claude Code

Download the certificate from the home page of the box, then:

```bash
export NODE_EXTRA_CA_CERTS=/path/to/hearthold-box-root.crt   # keep it in the profile of your terminal
claude mcp add --scope user --transport http hearthold https://<address>:8444/mcp --header "Authorization: Bearer <token>"
claude mcp list   # hearthold … Connected
```

With a domain name (`--domain`), the certificate is not needed and the address is `https://hearthold.<domain>/mcp`.

### Open WebUI

Follow [the Open WebUI section](#open-webui-http) with the address `https://<address>:8444/mcp`. Open WebUI must also know the certificate of the box: mount `hearthold-box-root.crt` in its container and give its path in `AIOHTTP_CLIENT_SESSION_TOOL_SERVER_SSL`. This setting comes from the source code of Open WebUI; we have not tried it with the box yet.

## Without the box

### Claude Desktop (local, stdio)

In `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "hearthold": {
      "command": "docker",
      "args": ["run", "--rm", "-i",
               "-v", "/path/to/config:/config:ro",
               "-v", "/path/to/data:/data",
               "--env-file", "/path/to/.env",
               "ghcr.io/hearthold-app/hearthold:0.11.0-alpha.1", "serve", "--stdio", "--config", "/config/hearthold.json"]
    }
  }
}
```

Without Docker: `"command": "node", "args": ["/path/to/hearthold/src/cli.mjs", "serve", "--stdio", "--config", "/path/to/hearthold.json"]`, with the `HEARTHOLD_*` variables in `"env"`. To try the fictional household, end with `"serve", "--stdio", "--demo"`.

### Open WebUI (HTTP)

Open WebUI 0.6.31 or later: in the admin settings, External Tools, add a connection of type **MCP (Streamable HTTP)**, URL `http://hearthold:8765/mcp` (or the HTTPS address of your proxy), authentication **Bearer** with the value of `HEARTHOLD_TOKEN`. Then turn the tools on for the model you want.

### LibreChat (HTTP)

In `librechat.yaml`:

```yaml
mcpServers:
  hearthold:
    type: streamable-http
    url: http://hearthold:8765/mcp
    headers:
      Authorization: "Bearer ${HEARTHOLD_TOKEN}"
```

### From another machine

Hearthold listens in plain HTTP. For a client on another machine, put an HTTPS proxy in front (Caddy, Nginx Proxy Manager, Traefik), preferably limited to your local network or your VPN. If a web client sends an `Origin` header, add that origin to `http.allowed_origins`.

## Which model?

The tools return compact JSON: a small model is enough for simple questions. **To keep everything at home**, use a local model (Ollama, through Open WebUI or LibreChat). The privacy rules are still useful then: they limit what a model can repeat or remember.
