# Brancher un client IA

## Claude Desktop (local, stdio)

Dans `claude_desktop_config.json` (Réglages → Développeur → Modifier la configuration) :

```json
{
  "mcpServers": {
    "gardya": {
      "command": "docker",
      "args": ["run", "--rm", "-i",
               "-v", "/chemin/vers/config:/config:ro",
               "-v", "/chemin/vers/data:/data",
               "--env-file", "/chemin/vers/.env",
               "ghcr.io/gardya/gardya:0.4.1-alpha.1", "serve", "--stdio", "--config", "/config/gardya.json"]
    }
  }
}
```

Sans Docker : `"command": "node", "args": ["/chemin/vers/gardya/src/cli.mjs", "serve", "--stdio", "--config", "/chemin/vers/gardya.json"]`, avec les variables `GARDYA_*` dans `"env"`.

Pour essayer avec le foyer fictif, remplacez la fin par `"serve", "--stdio", "--demo"`.

## Open WebUI (HTTP)

Open WebUI 0.6.31 et plus récent sait parler MCP en HTTP : Réglages d'administration → Outils externes → Ajouter une connexion :
- type : **MCP (Streamable HTTP)** ;
- URL : `http://gardya:8765/mcp` (ou l'adresse HTTPS de votre proxy) ;
- authentification : **Bearer**, avec la valeur de `GARDYA_TOKEN`.

Activez ensuite les outils sur le modèle voulu.

## LibreChat (HTTP)

Dans `librechat.yaml` :

```yaml
mcpServers:
  gardya:
    type: streamable-http
    url: http://gardya:8765/mcp
    headers:
      Authorization: "Bearer ${GARDYA_TOKEN}"
```

## Accès depuis un autre hôte

Gardya écoute en HTTP simple. Pour un client sur une autre machine, mettez un proxy HTTPS devant (Caddy, Nginx Proxy Manager, Traefik), de préférence limité à votre réseau local ou à votre VPN. Si un client web envoie un en-tête `Origin`, ajoutez cette origine dans `http.allowed_origins`.

## Quel modèle ?

Les outils renvoient du JSON compact : un petit modèle suffit pour les questions simples. **Pour que rien ne quitte la maison**, utilisez un modèle local (Ollama, via Open WebUI ou LibreChat). Les règles de confidentialité restent utiles même dans ce cas : elles limitent ce qu'un modèle peut répéter ou garder en mémoire.
