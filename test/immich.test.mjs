import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Immich } from '../src/connectors/immich.mjs';
import { Policy } from '../src/privacy.mjs';
import { buildTools } from '../src/tools.mjs';
import { loadConfig } from '../src/config.mjs';

const asset = (id, o = {}) => ({ id, type: 'IMAGE', originalFileName: `passeport-${id}.jpg`, originalPath: '/photos/x', localDateTime: '2024-05-12T21:20:34.000Z',
  fileCreatedAt: '2024-05-12T19:20:34.000Z', isArchived: false, isTrashed: false, isFavorite: false, visibility: 'timeline',
  exifInfo: { city: 'Lyon', country: 'France', latitude: 45.76, longitude: 4.83, description: 'Légende privée', make: 'Phone' }, people: [{ name: 'Sacha' }], ...o });

function fake(items, status = 200) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url: String(url), opts, body: JSON.parse(opts.body) });
    return { ok: status === 200, status, json: async () => ({ assets: { count: items.length, items } }) };
  };
  return { calls, fetchImpl };
}

test('immich: smart search request, API key header, dates as bounds', async () => {
  const f = fake([asset('a1')]);
  const im = new Immich({ url: 'http://immich:2283', public_url: 'https://photos.example.org', api_key: 'k' }, f.fetchImpl);
  const r = await im.search({ query: 'beach', from: '2024-01-01', to: '2024-12-31', size: 10 });
  assert.equal(f.calls[0].url, 'http://immich:2283/api/search/smart');
  assert.equal(f.calls[0].opts.headers['x-api-key'], 'k');
  assert.equal(f.calls[0].opts.redirect, 'error');
  assert.deepEqual([f.calls[0].body.takenAfter, f.calls[0].body.takenBefore], ['2024-01-01T00:00:00.000Z', '2024-12-31T23:59:59.999Z']);
  assert.equal(r[0].taken, '2024-05-12 21:20', 'local time where the photo was taken');
  assert.equal(r[0].link, 'https://photos.example.org/photos/a1');
  await assert.rejects(new Immich({ url: 'http://immich:2283', api_key: 'bad' }, fake([], 401).fetchImpl).search({ query: 'x', size: 1 }), /asset.read/);
});

test('search_photos: no image, caption, GPS or file name; archived and hidden left out; people only if allowed', async () => {
  const f = fake([asset('a1'), asset('a2', { isArchived: true }), asset('a3', { visibility: 'locked' }), asset('a4', { isTrashed: true }), asset('a5', { type: 'VIDEO', exifInfo: {} })]);
  const entries = [];
  const tool = (policy, englishOnly = true) => buildTools({ photos: new Immich({ url: 'http://immich:2283', api_key: 'k' }, f.fetchImpl), englishOnly, policy, audit: { record: (e) => entries.push(e) } })
    .find((t) => t.name === 'search_photos');
  const t = tool(new Policy({}));
  assert.match(t.description, /IN ENGLISH/);
  const r = await t.run({ query: 'beach' });
  assert.deepEqual(r.photos.map((p) => p.link.split('/').at(-1)), ['a1', 'a5']);
  const text = JSON.stringify(r);
  for (const leak of ['passeport', 'Légende', '45.76', '4.83', 'Sacha', '/photos/x', 'Phone']) assert.ok(!text.includes(leak), `${leak} not shared`);
  assert.equal(r.photos[0].place, 'Lyon, France');
  assert.equal(r.photos[1].place, null);
  assert.equal(r.photos[1].type, 'video');
  assert.deepEqual(entries.at(-1).withheld, ['3 archived or hidden']);
  assert.deepEqual(entries.at(-1).shown, ['a1', 'a5']);

  const open = await tool(new Policy({ photos: { show_people: true, show_place: false, include_archived: true } }), false).run({ query: 'beach', limit: 5 });
  assert.deepEqual(open.photos.map((p) => p.link.split('/').at(-1)), ['a1', 'a2', 'a5']);
  assert.deepEqual(open.photos[0].people, ['Sacha']);
  assert.equal(open.photos[0].place, undefined);
  assert.doesNotMatch(tool(new Policy({}), false).description, /ENGLISH/);

  assert.equal((await tool(new Policy({})).run({ query: 'beach', limit: 1 })).photos.length, 1);
  await assert.rejects(t.run({ query: '  ' }), /empty/);
  await assert.rejects(t.run({ query: 'x', from: '2024-02-30' }), /from must/);
  await assert.rejects(t.run({ query: 'x', from: '2024-05-01', to: '2024-01-01' }), /after/);
  assert.throws(() => new Policy({ photos: { max_results: 0 } }), /max_results/);
  assert.throws(() => new Policy({ photos: { show_people: 'yes' } }), /show_people/);
});

test('configuration: immich API key from the environment', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
  const f = path.join(dir, 'c.json');
  fs.writeFileSync(f, JSON.stringify({ immich: { url: 'http://immich:2283/' } }));
  assert.throws(() => loadConfig({ file: f, env: {} }), /IMMICH_API_KEY/);
  const cfg = loadConfig({ file: f, env: { HEARTHOLD_IMMICH_API_KEY: 'k' } });
  assert.equal(cfg.immich.url, 'http://immich:2283');
  assert.equal(cfg.immich.public_url, 'http://immich:2283');
  assert.equal(cfg.immich.english_only, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Immich: a search that never answers says why, instead of hanging', async () => {
  const { Immich } = await import('../src/connectors/immich.mjs');
  let signal;
  const never = async (_, o) => { signal = o.signal; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  await assert.rejects(new Immich({ url: 'http://immich:2283', api_key: 'k' }, never).search({ query: 'a cat', size: 3 }), /still downloading its search model/);
  assert.ok(signal instanceof AbortSignal);
});
