// Immich connector, read-only: smart search (the CLIP model of your own Immich) and metadata. Never fetches an image.
// Use an API key with the asset.read permission only.
import { clean, readJson } from '../privacy.mjs';

export class Immich {
  constructor({ url, public_url, api_key }, fetchImpl = fetch) {
    this.api = url + '/api';
    this.web = (public_url || url) + '/photos/';
    this.key = api_key;
    this.fetch = fetchImpl;
  }

  /** Assets matching a description, best first, with their date, place and people. */
  async search({ query, from, to, size }) {
    const body = { query, size: Math.min(size, 100), withExif: true, withPeople: true, visibility: 'timeline' };
    if (from) body.takenAfter = `${from}T00:00:00.000Z`;
    if (to) body.takenBefore = `${to}T23:59:59.999Z`;
    const r = await this.fetch(new URL(this.api + '/search/smart'), { method: 'POST', redirect: 'error', body: JSON.stringify(body), signal: AbortSignal.timeout(90_000),
      headers: { 'x-api-key': this.key, 'Content-Type': 'application/json', Accept: 'application/json' } }).catch((e) => {
      // The first search waits for Immich to download its model, for ever if a DNS filter blocks it.
      throw e.name === 'TimeoutError' ? new Error('Immich: no answer in 90 s; is it still downloading its search model (huggingface.co, hf.co)?') : e;
    });
    if (r.status === 401 || r.status === 403) throw new Error(`Immich: access refused (HTTP ${r.status}), check the API key and its asset.read permission`);
    if (!r.ok) throw new Error(`Immich HTTP ${r.status}`);
    const j = await readJson(r, 'Immich');
    return (j.assets?.items || []).map((a) => ({
      id: String(a.id),
      owner: a.ownerId ? String(a.ownerId) : null, // Immich user id, used to scope members, never shown
      type: a.type === 'VIDEO' ? 'video' : 'photo',
      // localDateTime is the wall-clock time where the picture was taken, written as if it were UTC
      taken: String(a.localDateTime || a.fileCreatedAt || '').slice(0, 16).replace('T', ' ') || null,
      city: clean(a.exifInfo?.city, 80) || null,
      country: clean(a.exifInfo?.country, 80) || null,
      people: (a.people || []).map((p) => clean(p.name, 80)).filter(Boolean),
      archived: !!a.isArchived || a.visibility === 'archive',
      hidden: !!a.isTrashed || (a.visibility && !['timeline', 'archive'].includes(a.visibility)),
      favorite: !!a.isFavorite,
      link: this.web + encodeURIComponent(a.id),
    }));
  }
}
