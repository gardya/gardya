// Questions to the household's assistant. The conversation lives in this page only: closed or reloaded, it is gone.
import { el, fr, icon, text } from './ui.mjs';
const T = fr ? {
  title: 'Demander', field: 'Posez une question à la maison', send: 'Envoyer la question', wait: 'Je regarde…', again: 'Nouvelle conversation', papers: 'Papiers montrés à l\'IA', me: 'Vous', it: 'Hearthold',
  tries: ['Qu\'est-ce que je dois payer bientôt ?', 'Quand finit mon assurance habitation ?', 'Combien me coûtent mes abonnements ?'],
  home: 'L\'IA tourne chez vous : rien ne sort de la maison.', away: (h) => `L'IA (${h}) reçoit votre question et les papiers utiles. Les papiers que vos règles gardent confidentiels ne lui sont pas montrés.`, demo: 'Démonstration : réponses préparées, aucune IA.',
  busy: 'Une question est déjà en cours.', limit: 'La limite d\'aujourd\'hui est atteinte. Elle évite une facture surprise.', model: 'L\'assistant n\'a pas répondu. Réessayez dans un moment.', off: 'La box est injoignable.',
} : {
  title: 'Ask', field: 'Ask the house a question', send: 'Send the question', wait: 'Looking…', again: 'New conversation', papers: 'Papers shown to the AI', me: 'You', it: 'Hearthold',
  tries: ['What do I have to pay soon?', 'When does my home insurance end?', 'How much do my subscriptions cost?'],
  home: 'The AI runs at home: nothing leaves the house.', away: (h) => `The AI (${h}) receives your question and the papers it needs. Papers your rules keep confidential are not shown to it.`, demo: 'Demonstration: prepared answers, no AI.',
  busy: 'A question is already being answered.', limit: 'Today\'s limit is reached. It prevents a surprise bill.', model: 'The assistant did not answer. Try again in a moment.', off: 'The box cannot be reached.',
};
export const title = T.title;
let turns = [], waiting = false, view = null, where = null;

/** The field of the first screen: it opens the conversation. */
export const askBar = () => el('a', { href: '#/ask', className: 'askbar' }, icon('spark'), text('span', '', T.field));

/** Made once: the question being typed and the answers survive a refresh of the page's data. */
export function askView(d) {
  const goes = d.demo ? T.demo : d.assistant.local ? T.home : T.away(d.assistant.host);
  if (view) { where.textContent = goes; return view; } // where the questions go may have changed on the box
  const thread = el('div', { className: 'thread' }), input = el('textarea', { rows: 1, maxLength: 1000, placeholder: T.field, enterKeyHint: 'send' }), go = el('button', { type: 'submit', className: 'go' }, icon('up'));
  thread.setAttribute('aria-live', 'polite'); input.setAttribute('aria-label', T.field); go.setAttribute('aria-label', T.send);
  where = text('p', 'where', goes);
  const say = (who, className, ...kids) => { const b = el('div', { className: `said ${className}` }, text('span', 'who', who), ...kids); thread.append(b); b.scrollIntoView({ block: 'nearest' }); return b; };
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
  async function ask(question) {
    if (waiting || !question.trim()) return;
    waiting = true; go.disabled = true; tries.hidden = true; again.hidden = false;
    const mine = { role: 'user', content: question.trim() };
    say(T.me, 'me', text('p', '', mine.content));
    const wait = say(T.it, 'it wait', text('p', '', T.wait));
    let r = null;
    try {
      const a = await fetch('ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turns: [...turns, mine].slice(-11), lang: fr ? 'fr' : 'en' }) });
      if (a.status === 401) return location.reload();
      r = await a.json().catch(() => ({ error: 'model' }));
    } catch { /* said below */ } finally { wait.remove(); waiting = false; go.disabled = false; }
    if (!r?.text) { say(T.it, 'it bad', text('p', '', !r ? T.off : T[r.error] || T.model)); input.value ||= question; return grow(); }
    turns.push(mine, { role: 'assistant', content: r.text });
    const papers = r.papers?.length ? el('details', {}, el('summary', {}, `${T.papers} (${r.papers.length})`), el('ul', {}, ...r.papers.map((p) => el('li', {}, icon('paper'),
      /^https?:\/\//.test(p.link || '') ? el('a', { href: p.link, target: '_blank', rel: 'noopener noreferrer', textContent: p.title }) : text('span', '', p.title))))) : null;
    say(T.it, 'it', text('p', '', r.text), papers);
  }
  const submit = () => { const q = input.value; if (waiting || !q.trim()) return; input.value = ''; grow(); ask(q); };
  const form = el('form', { className: 'composer' }, input, go);
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  const tries = el('div', { className: 'tries' }, ...T.tries.map((q) => { const b = el('button', { type: 'button', textContent: q }); b.addEventListener('click', () => ask(q)); return b; }));
  const again = el('button', { type: 'button', className: 'quiet', textContent: T.again, hidden: true });
  again.addEventListener('click', () => { if (waiting) return; turns = []; thread.replaceChildren(); tries.hidden = false; again.hidden = true; });
  view = [where, thread, tries, again, form];
  return view;
}
export function forget() { turns = []; view = null; }
