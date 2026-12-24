// Scheduled triage: « hearthold serve --http » runs the triage once a day at a fixed time. Off by default.
// It is the same triage as the command (same privacy rules, same daily caps), and it only proposes:
// writing to Paperless stays a separate command that names the run (hearthold triage --apply).
import fs from 'node:fs';
import path from 'node:path';

const KEYS = ['at', 'timezone', 'max_docs'];

/** Validate triage.schedule: null (off) or { at: "03:00", timezone?, max_docs? }. */
export function parseSchedule(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('triage.schedule: null or { "at": "03:00" }');
  for (const k of Object.keys(raw)) if (!KEYS.includes(k)) throw new Error(`triage.schedule.${k}: unknown setting (${KEYS.join(', ')})`);
  const s = { timezone: 'Europe/Paris', max_docs: 10, ...raw };
  if (typeof s.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.at)) throw new Error('triage.schedule.at: a time such as "03:00"');
  if (s.at > '23:55') throw new Error('triage.schedule.at: 23:55 at the latest (later, a slow minute would skip the day)');
  if (!(Number.isInteger(s.max_docs) && s.max_docs >= 1 && s.max_docs <= 1000)) throw new Error('triage.schedule.max_docs: integer in 1..1000');
  try { localTime(new Date(0), s.timezone); } catch { throw new Error('triage.schedule.timezone: unknown time zone'); }
  return s;
}

/** Day and time on the clock of the household. */
export function localTime(now, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Counts only: titles never go to the log. */
export function summary(r) {
  const n = r.proposals.length;
  return `scheduled triage ${r.run}: ${n} proposal(s), ${r.calls} document(s) sent to the model, ${r.not_sent.length} not sent`
    + (r.stopped ? `, stopped: ${r.stopped} (${r.remaining} left)` : '') + (n ? `; nothing written, to write them: hearthold triage --apply ${r.run}` : '');
}

/**
 * tick() runs the triage when its time has passed and it has not run today. The day is written down BEFORE the run:
 * a crash or a restart can never run it twice, and a failure waits for the next day (the triage resumes where it was).
 * A machine that was off at the chosen time runs it when it comes back, the same day.
 */
export function createScheduler({ schedule, stateDir, run, log }) {
  const dir = path.join(stateDir, 'triage'), file = path.join(dir, 'schedule.json');
  let running = false, broken = false;
  const lastDay = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).day ?? null; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  const mark = (day) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ day }) + '\n', { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  };
  return {
    async tick(now = new Date()) {
      const { day, time } = localTime(now, schedule.timezone);
      if (running || broken || time < schedule.at) return null;
      try {
        if (lastDay() === day) return null;
        mark(day);
      } catch (e) { // without a memory it could run every minute: it does not run at all
        broken = true;
        log(`WARNING: scheduled triage off until the next start: ${file} cannot be used (${e.code || 'not valid JSON'}), see triage.state_dir`);
        return null;
      }
      running = true;
      try {
        const r = await run(now);
        log(summary(r));
        return r;
      } catch (e) {
        log(`WARNING: scheduled triage failed, next try tomorrow: ${e.message}`);
        return null;
      } finally { running = false; }
    },
    start(every = 60000) {
      const t = setInterval(() => this.tick(), every);
      t.unref();
      this.tick();
      return () => clearInterval(t);
    },
  };
}
