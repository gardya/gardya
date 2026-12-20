// Wallos connector: reads the Wallos SQLite database (mounted read-only), active subscriptions only.
// The database (and its WAL journal) is copied to a temporary folder first, so Wallos is never locked or modified.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clean } from '../privacy.mjs';

const CYCLES = { Daily: 'daily', Weekly: 'weekly', Monthly: 'monthly', Yearly: 'yearly', 'One-time': 'once' };

export class Wallos {
  constructor({ db, public_url }) {
    this.db = db;
    this.link = public_url || null;
  }

  async list() {
    const { DatabaseSync } = await import('node:sqlite');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallos-'));
    try {
      for (const f of ['', '-wal']) if (fs.existsSync(this.db + f)) fs.copyFileSync(this.db + f, path.join(dir, 'wallos.db' + f));
      const db = new DatabaseSync(path.join(dir, 'wallos.db'), { readOnly: true });
      try {
        const rows = db.prepare(`select s.name, s.price, cur.code as currency, s.frequency, c.name as cycle, s.next_payment, s.notes,
          cat.name as category, s.auto_renew, s.cancellation_date, h.name as payer from subscriptions s left join cycles c on c.id = s.cycle
          left join household h on h.id = s.payer_user_id
          left join categories cat on cat.id = s.category_id left join currencies cur on cur.id = s.currency_id
          where s.inactive = 0 order by s.next_payment`).all();
        return rows.map((r) => ({
          name: clean(r.name, 80), price: Number(r.price), currency: r.currency || 'EUR', cycle: CYCLES[r.cycle] || 'monthly',
          every: Number(r.frequency) || 1, next_payment: r.next_payment || null, category: r.category || null,
          auto_renew: !!r.auto_renew, cancellation_date: r.cancellation_date || null, notes: r.notes || null, payer: r.payer || null, link: this.link,
        }));
      } finally { db.close(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
}
