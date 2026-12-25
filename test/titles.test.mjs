// A paper filed under an allowed type, which only betrays itself far into its text: its title must not leave by any list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Paperless } from '../src/connectors/paperless.mjs';
import { collectDeadlines } from '../src/tools.mjs';
import { loadConfig } from '../src/config.mjs';

test('titles: a list judges a paper on its whole text, for the deadlines as for the search', async () => {
  const { policy } = loadConfig({ demo: true }), json = (x) => new Response(JSON.stringify(x), { headers: { 'Content-Type': 'application/json' } });
  const doc = { id: 7, title: 'Divers mars', document_type: 1, tags: [], custom_fields: [{ field: 1, value: '2026-12-31' }], content: `${'mot '.repeat(400)} Bulletin de paie. Net à payer 1 900 €` };
  const paperless = new Paperless({ url: 'http://paperless:8000', token: 't' }, policy, async (u) => {
    const { pathname: p, searchParams: q } = new URL(u);
    if (p === '/api/document_types/') return json({ results: [{ id: 1, name: 'Facture' }] });
    if (p === '/api/custom_fields/') return json({ results: ['Échéance', 'Deadline', policy.rules.documents.deadline_field].filter(Boolean).map((name) => ({ id: 1, name })) });
    if (p === '/api/documents/') return json({ count: 1, results: [q.get('truncate_content') ? { ...doc, content: doc.content.slice(0, 550) } : doc] }); // as Paperless does
    return json({ results: [] });
  });
  const found = (await paperless.search('mars')).documents; assert.equal(found.length, 1); assert.equal(policy.classify(found[0]).show, false);
  paperless.names = async () => ({ types: new Map([[1, 'Facture']]), corr: new Map(), tags: new Map(), deadline: 1, label: null });
  const due = await collectDeadlines({ documents: paperless, policy }, '2026-12-01', '2027-01-31'); assert.equal(due.length, 1, 'the date stays useful'); assert.equal(due[0].source, 'documents (confidential)'); assert.doesNotMatch(JSON.stringify(due), /Divers/);
});
