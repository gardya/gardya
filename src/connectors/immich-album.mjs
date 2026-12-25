// The photos of an album of Immich, for « hearthold dossier inventaire » only: what the household itself chose to show its insurance.
// A key of its own (album.read, asset.read, asset.view): the one of the AI assistant still cannot open an image, and never sees this one.
import { clean, readJson } from '../privacy.mjs';

const MAX_PHOTOS = 200;

export class ImmichAlbum {
  constructor({ url, public_url, inventory_key, inventory_album }, fetchImpl = fetch) {
    this.api = url + '/api';
    this.web = (public_url || url) + '/photos/';
    this.key = inventory_key;
    this.album = inventory_album;
    this.fetch = fetchImpl;
  }

  async call(path, body = null) {
    const r = await this.fetch(new URL(this.api + path), { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(60_000), ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { 'x-api-key': this.key, ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    if (r.status === 401 || r.status === 403) throw new Error(`Immich: access refused (HTTP ${r.status}), the key of the inventory needs album.read, asset.read and asset.view`);
    if (!r.ok) throw new Error(`Immich HTTP ${r.status}`);
    return r;
  }

  /** The photos of the album, or null without such an album. */
  async list() {
    const same = (s) => String(s ?? '').normalize('NFC').trim().toLowerCase();
    const albums = (await readJson(await this.call('/albums'), 'Immich')).filter((a) => same(a.albumName) === same(this.album));
    if (!albums.length) return null;
    const out = new Map();
    let page = 1, videos = 0, more = false;
    while (page) {
      const { assets } = await readJson(await this.call('/search/metadata', { albumIds: albums.map((a) => a.id), withExif: true, size: 250, page }), 'Immich');
      for (const a of assets?.items || []) {
        if (a.isTrashed || (a.visibility && !['timeline', 'archive'].includes(a.visibility))) continue;
        if (a.type !== 'IMAGE') { videos++; continue; }
        out.set(String(a.id), { id: String(a.id), owner: a.ownerId ? String(a.ownerId) : null, taken: String(a.localDateTime || a.fileCreatedAt || '').slice(0, 10),
          text: clean(a.exifInfo?.description, 200) || '', link: this.web + encodeURIComponent(a.id) });
      }
      page = Number(assets?.nextPage) || 0;
      if (out.size >= MAX_PHOTOS) { more = page > 0 || out.size > MAX_PHOTOS; break; }
    }
    return { photos: [...out.values()].slice(0, MAX_PHOTOS), videos, more };
  }

  /** The preview made by Immich, about 1440 pixels: enough for an insurer, and without the place written in the original file. */
  async preview(id, max) {
    const r = await this.call(`/assets/${encodeURIComponent(id)}/thumbnail?size=preview`), parts = [];
    let size = 0;
    for await (const c of r.body ?? []) { if ((size += c.length) > max) throw new Error('Immich: a preview is too large'); parts.push(c); }
    return { data: Buffer.concat(parts), mime: String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
  }
}
