// When someone leaves the household (separation, end of a flat share, a child moving out): what is theirs,
// and what to do about it. Hearthold only reads its sources, so it writes nothing anywhere: it makes the
// inventory and the plan, and a person carries it out in each application.
import fs from 'node:fs';
import { owners, envSuffix } from './members.mjs';
import { ENV_PREFIX } from './meta.mjs';

const MAX_LISTED = 500;

/**
 * Everything attributed to a member, source by source: identifiers, links, and titles only where the privacy
 * rules allow them (a payslip or a document that looks like recovery codes is listed by number and type only).
 * Never any content.
 */
export async function memberReport(sources, household, id, audit = null) {
  const member = household.members.find((m) => m.id === id);
  if (!member) throw new Error(`unknown member: ${id}`);
  const split = (kind, items, view) => {
    const own = [], joint = [];
    for (const x of items) {
      const o = owners(household, kind, x);
      if (o.shared || !o.members.includes(id)) continue;
      const v = view(x);
      if (o.members.length > 1) joint.push({ ...v, with: o.members.filter((m) => m !== id) }); else own.push(v);
    }
    return { own: own.slice(0, MAX_LISTED), joint: joint.slice(0, MAX_LISTED), total: own.length + joint.length };
  };
  const r = { member: { id: member.id, name: member.name }, generated: new Date().toISOString().slice(0, 19) };
  if (sources.documents?.inventory) {
    const policy = sources.policy;
    r.documents = split('document', await sources.documents.inventory({ judged: true }), (d) => {
      const c = policy ? policy.classify(d) : { show: false }; // on its whole text, not on its title alone
      return { id: d.id, title: c.show || c.dateOnly ? d.title : null, type: d.type ?? null, link: d.link };
    });
  }
  if (sources.calendar?.calendars) {
    const cals = (await sources.calendar.calendars()).map((c) => ({ calendar: c.name, calendar_path: decodeURIComponent(c.url.pathname).replace(/^\/+|\/+$/g, '') }));
    r.calendars = split('event', cals, (c) => ({ name: c.calendar, path: c.calendar_path }));
  }
  if (sources.finances) {
    const accounts = (await sources.finances.snapshot()).accounts.filter((a) => !a.closed);
    r.accounts = split('row', accounts.map((a) => ({ ...a, account: a.name })), (a) => ({ name: a.name, off_budget: a.offbudget || undefined }));
  }
  if (sources.subscriptions) {
    r.subscriptions = split('subscription', await sources.subscriptions.list(), (s) => ({ name: s.name, price: s.price, currency: s.currency, cycle: s.cycle, next_payment: s.next_payment }));
  }
  if (sources.photos) r.photos = { immich_users: [...member.photo_owners], note: 'photos are listed in Immich, per user' };
  if (audit) {
    const mine = audit.tail(10000).filter((e) => e.client === id);
    r.activity = { calls: mine.length, last: mine.at(-1)?.at ?? null };
  }
  return r;
}

/** The exit plan: configuration and secrets to remove, then what to do in each application. Writes nothing. */
export function exitPlan(report, { configFile = null } = {}) {
  const id = report.member.id;
  const steps = [];
  const plan = {
    member: report.member,
    writes: 'none: Hearthold reads its sources only; every step below is done by a person',
    hearthold: {
      remove_from_config: `the entry { "id": "${id}", … } of "members"`,
      remaining_members: null,
      delete_secrets: [`${ENV_PREFIX}TOKEN${envSuffix(id)}`, `${ENV_PREFIX}CALENDAR_TOKEN${envSuffix(id)}`],
      then: 'restart Hearthold: from then on, their token and calendar key are refused',
    },
    steps,
    checklist: [
      'Change the passwords of every account that was shared (streaming, energy supplier, bank access, home Wi-Fi), and the door or alarm codes.',
      'Remove their access to the applications themselves: Paperless, Immich, Actual, the calendar server, the password manager organisation.',
      'Revoke their devices and keys: VPN profile, SSH keys, phone sessions of the household apps.',
      'Contracts and direct debits in both names: decide who keeps them, and tell the companies (insurance, energy, internet, rent).',
      'Their personal papers may be wanted by them: export before deleting (Paperless can download a selection as a ZIP).',
    ],
  };
  if (configFile) {
    try {
      const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      plan.hearthold.remaining_members = (raw.members || []).filter((m) => m && m.id !== id);
    } catch { /* the plan stays valid without it */ }
  }
  const d = report.documents;
  if (d?.total) steps.push({ source: 'Paperless', action: `${d.own.length} document(s) are theirs alone: give them a copy (export), then transfer them (change the owner or the tag) or delete them.`
    + (d.joint.length ? ` ${d.joint.length} are tagged for them and someone else: decide who keeps each.` : ''), items: [...d.own, ...d.joint] });
  const c = report.calendars;
  if (c?.total) steps.push({ source: 'Calendar', action: `Export then delete or hand over ${c.total} calendar(s); remove their user on the calendar server.`, items: [...c.own, ...c.joint] });
  const a = report.accounts;
  if (a?.total) steps.push({ source: 'Budget (Actual)', action: `Close ${a.total} account(s) in Actual (keeping the history), and the bank link if any.`, items: [...a.own, ...a.joint] });
  const s = report.subscriptions;
  if (s?.total) steps.push({ source: 'Subscriptions (Wallos)', action: `${s.total} subscription(s) paid by them: cancel, or change the payer.`, items: [...s.own, ...s.joint] });
  if (report.photos?.immich_users.length) steps.push({ source: 'Photos (Immich)', action: 'Let them download their library, stop partner sharing, then delete their Immich user.', items: report.photos.immich_users.map((u) => ({ immich_user: u })) });
  if (!steps.length) steps.push({ source: '—', action: 'Nothing attributed to them in the configured sources.', items: [] });
  return plan;
}

/** Human-readable text of a report or plan, for the terminal. */
export function formatReport(r) {
  const L = [`Member ${r.member.id} (${r.member.name}) — inventory of ${r.generated}`];
  const sec = (title, x, line) => {
    if (!x) return;
    L.push('', `${title}: ${x.total}`);
    for (const i of x.own) L.push(`  - ${line(i)}`);
    for (const i of x.joint) L.push(`  - ${line(i)} (jointly with ${i.with.join(', ')})`);
  };
  sec('Documents', r.documents, (i) => `#${i.id} ${i.title ?? '(title withheld by the privacy rules)'}${i.type ? ` [${i.type}]` : ''} ${i.link}`);
  sec('Calendars', r.calendars, (i) => `${i.name} (${i.path})`);
  sec('Budget accounts', r.accounts, (i) => `${i.name}${i.off_budget ? ' (off budget)' : ''}`);
  sec('Subscriptions', r.subscriptions, (i) => `${i.name}: ${i.price} ${i.currency} ${i.cycle}, next ${i.next_payment ?? '—'}`);
  if (r.photos) L.push('', `Photos: Immich user(s) ${r.photos.immich_users.join(', ') || '(none configured)'}`);
  if (r.activity) L.push('', `Calls with their token: ${r.activity.calls}, last ${r.activity.last ?? 'never'}`);
  return L.join('\n');
}

export function formatPlan(p) {
  const L = [`Exit plan for ${p.member.id} (${p.member.name}). Writes: ${p.writes}.`, '', '1. Hearthold',
    `   - Remove from the configuration: ${p.hearthold.remove_from_config}`];
  if (p.hearthold.remaining_members) L.push('   - "members" becomes:', ...JSON.stringify(p.hearthold.remaining_members, null, 2).split('\n').map((l) => '       ' + l));
  L.push(`   - Delete the secrets: ${p.hearthold.delete_secrets.join(', ')}`, `   - Then ${p.hearthold.then}`);
  p.steps.forEach((s, i) => {
    L.push('', `${i + 2}. ${s.source}`, `   ${s.action}`);
    for (const it of s.items.slice(0, 50)) L.push(`   - ${it.link ? `#${it.id} ${it.title ?? `[${it.type ?? 'confidential'}]`} ${it.link}` : it.name ?? it.immich_user}`);
    if (s.items.length > 50) L.push(`   - … ${s.items.length - 50} more (use --json)`);
  });
  L.push('', `${p.steps.length + 2}. Outside the applications`, ...p.checklist.map((c) => `   - ${c}`));
  return L.join('\n');
}
