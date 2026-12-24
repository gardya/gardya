import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarProfile } from '../src/apple.mjs';

const get = (xml, key) => xml.match(new RegExp(`<key>${key}</key><(?:string|integer)>([^<]*)<`))?.[1];

test('iPhone profile: address, port, account and password of the calendars', () => {
  const xml = calendarProfile({ url: 'https://192.168.1.10:8445', user: 'famille', password: 'a<b&c' });
  assert.equal(get(xml, 'CalDAVHostName'), '192.168.1.10'); assert.equal(get(xml, 'CalDAVPort'), '8445');
  assert.equal(get(xml, 'CalDAVPrincipalURL'), '/famille/'); assert.equal(get(xml, 'CalDAVUsername'), 'famille');
  assert.equal(get(xml, 'CalDAVPassword'), 'a&lt;b&amp;c'); assert.match(xml, /<key>CalDAVUseSSL<\/key><true\/>/);
  assert.equal(get(calendarProfile({ url: 'https://agenda.example.org', user: 'x', password: 'y' }), 'CalDAVPort'), '443');
});

test('iPhone profile: installed again, it replaces the first one', () => {
  const ids = (p) => [...calendarProfile({ url: 'https://192.168.1.10:8445', user: 'famille', password: p }).matchAll(/<key>PayloadUUID<\/key><string>([^<]+)/g)].map((m) => m[1]);
  assert.deepEqual(ids('first'), ids('second')); assert.equal(new Set(ids('x')).size, 2);
  for (const u of ids('x')) assert.match(u, /^[0-9A-F]{8}-[0-9A-F]{4}-5[0-9A-F]{3}-8[0-9A-F]{3}-[0-9A-F]{12}$/);
});

test('iPhone profile: never without HTTPS nor password', () => {
  assert.throws(() => calendarProfile({ url: 'http://192.168.1.10', user: 'x', password: 'y' }), /https/);
  assert.throws(() => calendarProfile({ url: 'https://192.168.1.10', user: 'x', password: '' }), /password/);
});
