# Brancher un client IA

[English version](clients.en.md)

## Avec la box

Ce que l'assistant lit part chez son fournisseur (Anthropic pour Claude), après le tri de Hearthold : les papiers retenus ne
sortent pas ([confidentialite.md](confidentialite.md)). Pour que rien ne sorte, voir [Quel modèle ?](#quel-modèle-).

### Claude Desktop (Windows, macOS)

L'ordinateur doit être sur le réseau de la maison. Il n'y a ni Docker ni certificat à installer.

1. Sur l'ordinateur, ouvrez la page d'accueil de la box et téléchargez **Claude Desktop** (`hearthold.mcpb`).
2. Double-cliquez sur le fichier. S'il ne s'ouvre pas : dans Claude Desktop, Réglages → Extensions → Paramètres avancés →
   Installer une extension.
3. Collez le jeton. Sur la box, `sudo box secrets share hearthold` l'affiche pendant 5 minutes sur une page, avec un bouton pour
   le copier.

Demandez ensuite : « Quelles sont mes échéances du mois ? »

Le fichier contient l'adresse et le certificat public de cette box, jamais le jeton. Il n'envoie le jeton qu'à cette adresse. Si
la box change d'adresse, `sudo box setup` prépare un nouveau fichier : téléchargez-le de nouveau.

| Message | Que faire |
|---|---|
| `token refused` | Recopier le jeton |
| `the box cannot be reached` | Revenir sur le réseau de la maison, ou allumer la box |
| `the certificate is not the one of this box` | Télécharger de nouveau le fichier sur la page d'accueil |

### Claude sur le téléphone ou dans le navigateur

**Ce n'est pas possible avec une box qui reste à la maison.** Les connecteurs de claude.ai, y compris ceux ajoutés dans Claude
Desktop, partent des serveurs d'Anthropic : il faudrait ouvrir la box à tout Internet. Nous le déconseillons.

### Claude Code

Téléchargez le certificat sur la page d'accueil de la box, puis :

```bash
export NODE_EXTRA_CA_CERTS=/chemin/vers/hearthold-box-root.crt   # à garder dans le profil du terminal
claude mcp add --scope user --transport http hearthold https://<adresse>:8444/mcp --header "Authorization: Bearer <jeton>"
claude mcp list   # hearthold … Connected
```

Avec un nom de domaine (`--domain`), le certificat n'est pas nécessaire et l'adresse est `https://hearthold.<domaine>/mcp`.

### Open WebUI

Suivez [la section Open WebUI](#open-webui-http) avec l'adresse `https://<adresse>:8444/mcp`. Open WebUI doit aussi connaître le
certificat de la box : montez `hearthold-box-root.crt` dans son conteneur et donnez son chemin dans
`AIOHTTP_CLIENT_SESSION_TOOL_SERVER_SSL`. Ce réglage vient du code d'Open WebUI ; nous ne l'avons pas encore essayé avec la box.

## Sans la box

### Claude Desktop (local, stdio)

Dans `claude_desktop_config.json` (Réglages → Développeur → Modifier la configuration) :

```json
{
  "mcpServers": {
    "hearthold": {
      "command": "docker",
      "args": ["run", "--rm", "-i",
               "-v", "/chemin/vers/config:/config:ro",
               "-v", "/chemin/vers/data:/data",
               "--env-file", "/chemin/vers/.env",
               "ghcr.io/hearthold-app/hearthold:0.11.0-alpha.1", "serve", "--stdio", "--config", "/config/hearthold.json"]
    }
  }
}
```

Sans Docker : `"command": "node", "args": ["/chemin/vers/hearthold/src/cli.mjs", "serve", "--stdio", "--config", "/chemin/vers/hearthold.json"]`, avec les variables `HEARTHOLD_*` dans `"env"`.

Pour essayer avec le foyer fictif, remplacez la fin par `"serve", "--stdio", "--demo"`.

### Open WebUI (HTTP)

Open WebUI 0.6.31 et plus récent sait parler MCP en HTTP : Réglages d'administration → Outils externes → Ajouter une connexion :
- type : **MCP (Streamable HTTP)** ;
- URL : `http://hearthold:8765/mcp` (ou l'adresse HTTPS de votre proxy) ;
- authentification : **Bearer**, avec la valeur de `HEARTHOLD_TOKEN`.

Activez ensuite les outils sur le modèle voulu.

### LibreChat (HTTP)

Dans `librechat.yaml` :

```yaml
mcpServers:
  hearthold:
    type: streamable-http
    url: http://hearthold:8765/mcp
    headers:
      Authorization: "Bearer ${HEARTHOLD_TOKEN}"
```

### Accès depuis un autre hôte

Hearthold écoute en HTTP simple. Pour un client sur une autre machine, mettez un proxy HTTPS devant (Caddy, Nginx Proxy Manager, Traefik), de préférence limité à votre réseau local ou à votre VPN. Si un client web envoie un en-tête `Origin`, ajoutez cette origine dans `http.allowed_origins`.

## Quel modèle ?

Les outils renvoient du JSON compact : un petit modèle suffit pour les questions simples. **Pour que rien ne quitte la maison**, utilisez un modèle local (Ollama, via Open WebUI ou LibreChat). Les règles de confidentialité restent utiles même dans ce cas : elles limitent ce qu'un modèle peut répéter ou garder en mémoire.
