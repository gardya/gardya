// The few messages people read through the box (box remote, box devices, installation), in its language: the English text is the key,
// as in box/lib/i18n.sh. BOX_MESSAGES is set by the box alone: elsewhere, and in the logs, everything stays in English.
import { FR } from './lang-fr.mjs';

export function tr(text, ...values) {
  const s = /^fr/i.test(process.env.BOX_MESSAGES || '') && Object.hasOwn(FR, text) ? FR[text] : text;
  let i = 0;
  return s.replace(/%s/g, () => String(values[i++]));
}
