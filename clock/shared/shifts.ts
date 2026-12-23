/** What happened on the clock, and how the record of it becomes hours. Used by the phone and the office alike. */
export type Ev =
  | { k: "in"; s: string; t: number; job?: string }
  | { k: "out"; s: string; t: number }
  /** The worker changes a time, or adds one that was missed. */
  | { k: "fix"; s: string; in: number; out: number | null; why: string; ask?: boolean; job?: string }
  | { k: "drop"; s: string; why: string; ask?: boolean }
  /** The office's own change, and its answers. */
  | { k: "set"; s: string; in: number; out: number | null; why: string; job?: string }
  | { k: "cut"; s: string; why: string }
  /** `of` is the change the office was looking at. If a newer one got in first, the answer doesn't count for it. */
  | { k: "ok" | "back"; s: string; of?: string }
  /** A job paid by the job. `sure` is the office's word that it matches one of its own fees exactly. */
  | { k: "fee"; s: string; t: number; name: string; amount: number; note: string; job?: string; ask?: boolean; sure?: boolean }
  /** The office paid someone who isn't on payroll. */
  /** `was` is what each item came to when it was paid: minutes for time, cents for a fee. */
  | { k: "paid"; s: string; t: number; amount: number; items: string[]; was?: number[]; round?: number }
  | { k: "hi"; user: string };
export interface Stamped { id: string; seq: number; by: "w" | "o"; /** When the website received it, by its own clock. */ at: number; ev: Ev }
export interface Span { in: number; out: number | null; gone: boolean; job?: string }
export interface Change { by: "w" | "o"; at: number; what: "fix" | "add" | "drop" | "late" | "ahead" | "ok" | "back" | "set"; from: Span | null; to: Span | null; why: string }
export interface Shift extends Span {
  id: string;
  /** What the button recorded, which no later change can touch. */
  real: { in: number | null; out: number | null };
  log: Change[]; review: boolean; safe: Span | null; fresh: boolean; asked: Span | null;
  /** The entry that last gave the office something to look at. */
  last?: string;
  /** Another shift that covers some of the same time, when nobody could have worked both. */
  over: string | null;
}
export const LATE = 10 * 60_000, AHEAD = 2 * 60_000;

/** Rebuilds every shift from the record. Nothing in the record is ever erased, so an edit always leaves its trail. */
export function replay(evs: Stamped[]): Shift[] {
  const m = new Map<string, Shift>();
  const span = (x: Span): Span => ({ in: x.in, out: x.out, gone: x.gone, job: x.job });
  for (const { id, ev, at, by } of [...evs].sort((a, b) => a.seq - b.seq)) {
    if (ev.k === "hi" || ev.k === "fee" || ev.k === "paid") continue;
    let s = m.get(ev.s);
    if (by === "w" && (ev.k === "set" || ev.k === "cut" || ev.k === "ok" || ev.k === "back")) continue;
    const flag = () => { if (!s!.review) { s!.review = true; s!.safe = span(s!); } };
    if (ev.k === "in" || ev.k === "out") {
      if (!s) { if (ev.k === "out") continue; s = { id: ev.s, in: ev.t, out: null, gone: false, job: ev.k === "in" ? ev.job : undefined, real: { in: ev.t, out: null }, log: [], review: false, safe: null, fresh: false, asked: null, over: null }; m.set(ev.s, s); }
      else if (ev.k === "out" && s.real.out === null) { s.real.out = ev.t; if (s.out === null) s.out = Math.max(ev.t, s.in); if (s.safe && s.safe.out === null) s.safe.out = s.out; if (s.asked && s.asked.out === null) s.asked.out = s.out; }
      else continue;
      // A time that hadn't come yet when it arrived means the phone's clock was ahead. "Back" uses the moment it arrived.
      if (by === "w" && ev.t - at > AHEAD && (ev.k === "in" || s.out === ev.t)) { flag(); s.last = id; if (ev.k === "in") s.safe!.in = at; else s.safe!.out = Math.max(at, s.safe!.in); s.log.push({ by, at, what: "ahead", from: null, to: null, why: ev.k === "in" ? "clock-in" : "clock-out" }); }
      if (at - ev.t > LATE) { flag(); s.last = id; s.log.push({ by, at, what: "late", from: null, to: null, why: ev.k === "in" ? "clock-in" : "clock-out" }); }
    } else if (ev.k === "fix" || ev.k === "drop") {
      const had = !!s, drop = ev.k === "drop"; if (!s) { if (ev.k === "drop") continue; s = { id: ev.s, in: ev.in, out: ev.out, gone: !!ev.ask, job: ev.job, real: { in: null, out: null }, log: [], review: true, safe: null, fresh: true, asked: null, over: null }; m.set(ev.s, s); }
      const to: Span = ev.k === "drop" ? { ...span(s), gone: true } : { in: ev.in, out: ev.out, gone: false, job: ev.job };
      s.log.push({ by, at, what: drop ? "drop" : had ? "fix" : "add", from: had ? span(s.asked ?? s) : null, to, why: ev.why });
      if (had) flag(); s.last = id;
      if (ev.ask) s.asked = to; else { Object.assign(s, to); s.asked = null; }
    } else if (ev.k === "set" || ev.k === "cut") {
      if (!s && ev.k === "cut") continue;
      const to: Span = ev.k === "cut" ? { ...span(s!), gone: true } : { in: ev.in, out: ev.out, gone: false, job: ev.job };
      const from = s ? span(s) : null;
      if (!s) { s = { id: ev.s, ...to, real: { in: null, out: null }, log: [], review: false, safe: null, fresh: false, asked: null, over: null }; m.set(ev.s, s); }
      s.log.push({ by, at, what: "set", from, to, why: ev.why }); Object.assign(s, to, { review: false, safe: null, asked: null, fresh: false });
    } else if (s) {
      if (ev.of && ev.of !== s.last) continue;
      const from = span(s);
      if (ev.k === "ok") { if (s.asked) Object.assign(s, s.asked); }
      else if (s.fresh) s.gone = true; else if (s.safe) Object.assign(s, s.safe);
      s.log.push({ by, at, what: ev.k, from, to: span(s), why: "" }); Object.assign(s, { review: false, safe: null, asked: null, fresh: false });
    }
  }
  const all = [...m.values()].sort((a, b) => a.in - b.in), end = (s: Shift) => s.out ?? Infinity;
  // Two phones can each start a shift. Of a pair, the shorter one is marked.
  for (const [i, a] of all.entries()) if (!a.gone) for (const b of all.slice(i + 1)) { if (b.in >= end(a)) break; if (!b.gone && Math.min(end(a), end(b)) - b.in >= 60_000) { const [less, more] = end(b) - b.in > end(a) - a.in ? [a, b] : [b, a]; less.over ??= more.id; } }
  return all;
}
export const live = (l: Shift[]) => l.filter((s) => !s.gone);
export const onNow = (l: Shift[]) => l.findLast((s) => !s.gone && s.out === null) ?? null;
/** Whole minutes, counted the way a person would from the times shown. The office can round finished times to the nearest 5 or 15. */
const min = (t: number, round = 1) => { const m = Math.floor(t / 60_000); return round > 1 ? Math.round(m / round) * round : m; };
export const minutes = (s: Span, now = Date.now(), round = 1) => Math.max(0, s.out === null ? min(now) - min(s.in) : min(s.out, round) - min(s.in, round));

export interface FeeSpan { t: number; name: string; amount: number; note: string; job?: string; gone: boolean }
export interface Fee extends FeeSpan { id: string; review: boolean; safe: FeeSpan | null; asked: FeeSpan | null; fresh: boolean; first: "w" | "o"; last?: string; log: { by: "w" | "o"; at: number; what: "add" | "change" | "drop" | "ok" | "back"; from: FeeSpan | null; to: FeeSpan; why: string }[] }
/** Rebuilds the jobs paid by the job, by the same rules as time. */
export function replayFees(evs: Stamped[]): Fee[] {
  const m = new Map<string, Fee>(), pick = (f: FeeSpan): FeeSpan => ({ t: f.t, name: f.name, amount: f.amount, note: f.note, job: f.job, gone: f.gone });
  for (const { id, ev, at, by } of [...evs].sort((a, b) => a.seq - b.seq)) {
    if (!("s" in ev)) continue; const f = m.get(ev.s), from = f ? pick(f) : null;
    if (ev.k === "fee") {
      const to: FeeSpan = { t: ev.t, name: ev.name, amount: ev.amount, note: ev.note, job: ev.job, gone: false }, w = by === "w";
      if (!f) { m.set(ev.s, { ...to, id: ev.s, gone: w && !!ev.ask, review: w && !ev.sure, safe: null, asked: w && ev.ask ? to : null, fresh: w && !ev.sure, first: by, last: id, log: [{ by, at, what: "add", from: null, to, why: "" }] }); continue; }
      if (w) f.last = id; f.log.push({ by, at, what: "change", from: f.asked ?? from, to, why: "" });
      if (!w) Object.assign(f, to, { review: false, safe: null, asked: null, fresh: false });
      else { if (!f.review) f.safe = from; f.review = true; if (ev.ask) f.asked = to; else { Object.assign(f, to); f.asked = null; } }
    } else if (!f) continue;
    else if (ev.k === "drop" && by === "w") { const to = { ...pick(f), gone: true }; f.last = id; f.log.push({ by, at, what: "drop", from, to, why: ev.why }); if (!f.review) { f.safe = from; f.review = true; } if (ev.ask) f.asked = to; else { f.gone = true; f.asked = null; } }
    else if (by === "o" && (ev.k === "cut" || ev.k === "ok" || ev.k === "back")) {
      if (ev.k !== "cut" && ev.of && ev.of !== f.last) continue;
      if (ev.k === "cut") f.gone = true; else if (ev.k === "ok") { if (f.asked) Object.assign(f, f.asked); } else if (f.fresh) f.gone = true; else if (f.safe) Object.assign(f, f.safe);
      f.log.push({ by, at, what: ev.k === "cut" ? "drop" : ev.k, from, to: pick(f), why: "" }); Object.assign(f, { review: false, safe: null, asked: null, fresh: false });
    }
  }
  return [...m.values()].sort((a, b) => a.t - b.t);
}
export interface Paid { t: number; was?: number; round: number }
/** When each shift or fee was paid and what it came to then, for people the office pays without payroll. */
export const paidOn = (evs: Stamped[]) => { const m = new Map<string, Paid>(); for (const { ev, by } of [...evs].sort((a, b) => a.seq - b.seq)) if (ev.k === "paid" && by === "o") ev.items.forEach((i, n) => m.set(i, { t: ev.t, was: ev.was?.[n], round: ev.round ?? 1 })); return m; };

const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const shiftDay = (day: string, n: number) => { const d = new Date(day + "T12:00:00"); d.setDate(d.getDate() + n); return dayOf(+d); };
export const weekOf = (day: string, starts: number) => shiftDay(day, -((new Date(day + "T12:00:00").getDay() - starts + 7) % 7));
export const at = (day: string, hm: string) => +new Date(`${day}T${hm}:00`);
export const hm = (t: number) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const spell = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h} h ${two(r)} min` : `${r} min`; };
export const short = (m: number) => `${Math.floor(m / 60)}:${two(m % 60)}`;
export const dayName = (day: string, long = false) => new Date(day + "T12:00:00").toLocaleDateString("en-US", long ? { weekday: "long", month: "long", day: "numeric" } : { weekday: "short", month: "short", day: "numeric" });

export interface Tally { regular: number; overtime: number; days: Map<string, number> }
/** A shift's minutes by work week. One that runs past midnight into a new work week belongs partly to each. */
function byWeek(s: Shift, weekStarts: number, now: number, round: number): [week: string, minutes: number][] {
  const m = minutes(s, now, round), w = weekOf(dayOf(s.in), weekStarts), next = shiftDay(w, 7), turn = at(next, "00:00");
  if ((s.out ?? now) <= turn) return [[w, m]]; const first = Math.min(m, Math.max(0, min(turn) - min(s.in, s.out === null ? 1 : round))); return [[w, first], [next, m - first]];
}
/** Minutes between two days, by the day each shift began. Past 40 hours in one work week, in the order worked, is overtime. */
export function tally(shifts: Shift[], from: string, to: string, weekStarts: number, now = Date.now(), whole = false, round = 1): Tally {
  const weeks = new Map<string, number>(), t: Tally = { regular: 0, overtime: 0, days: new Map() };
  for (const s of [...shifts].sort((a, b) => a.in - b.in)) {
    if (s.gone || (s.out === null && !whole)) continue;
    const day = dayOf(s.in), m = minutes(s, now, round); let over = 0;
    for (const [w, n] of byWeek(s, weekStarts, now, round)) { const had = weeks.get(w) ?? 0; over += Math.max(0, had + n - 2400) - Math.max(0, had - 2400); weeks.set(w, had + n); }
    if (day < from || day > to) continue;
    t.regular += m - over; t.overtime += over; t.days.set(day, (t.days.get(day) ?? 0) + m);
  }
  return t;
}
export interface Earned { fees: number; extra: number; otExtra: number }
/**
 * Pay on top of the usual hourly rate, in cents: flat fees, and jobs with their own rate.
 * In a week with overtime, that money also raises the overtime rate, so half of its hourly share is owed on each overtime hour.
 */
export function earned(shifts: Shift[], fees: Fee[], from: string, to: string, weekStarts: number, base: number, rates: Map<string, number>, round = 1): Earned {
  const wk = new Map<string, { m: number; ot: number; otIn: number; add: number }>(), out: Earned = { fees: 0, extra: 0, otExtra: 0 }, wkOf = (k: string) => { let w = wk.get(k); if (!w) wk.set(k, (w = { m: 0, ot: 0, otIn: 0, add: 0 })); return w; }, week = (d: string) => wkOf(weekOf(d, weekStarts)), inside = (d: string) => d >= from && d <= to;
  for (const s of [...shifts].sort((a, b) => a.in - b.in)) {
    if (s.gone || s.out === null) continue; const d = dayOf(s.in), m = minutes(s, 0, round), more = s.job && rates.has(s.job) ? Math.round(((rates.get(s.job)! - base) * m) / 60) : 0;
    let left = more; const parts = byWeek(s, weekStarts, 0, round);
    parts.forEach(([k, n], i) => { const w = wkOf(k), over = Math.max(0, w.m + n - 2400) - Math.max(0, w.m - 2400), part = i === parts.length - 1 ? left : Math.round((more * n) / (m || 1)); left -= part; w.m += n; w.ot += over; w.add += part; if (inside(d)) w.otIn += over; });
    if (inside(d)) out.extra += more;
  }
  for (const f of fees) if (!f.gone) { const d = dayOf(f.t); week(d).add += f.amount; if (inside(d)) out.fees += f.amount; }
  for (const w of wk.values()) if (w.otIn && w.m) out.otExtra += Math.round((w.add / w.m) * w.otIn * 0.5);
  return out;
}
/** Says what is wrong with a pair of times, or nothing. */
export function wrong(shifts: Shift[], id: string, a: number, b: number | null, now = Date.now()): string {
  if (!Number.isFinite(a) || (b !== null && !Number.isFinite(b))) return "Fill in both times.";
  if (a > now + 60_000 || (b !== null && b > now + 60_000)) return "That time hasn't happened yet.";
  if (b !== null && b <= a) return "The end needs to be after the start.";
  if (b !== null && b - a > 24 * 3600_000) return "One stretch can't be longer than a day.";
  const x = live(shifts).find((s) => s.id !== id && a < (s.out ?? now) && (b ?? now) > s.in);
  return x ? `That overlaps ${clock(x.in)} to ${x.out ? clock(x.out) : "now"}.` : "";
}
/** Long enough that it's more likely a slip, like 5:00 AM for 5:00 PM. */
export const tooLong = (a: number, b: number | null) => (b !== null && b - a > 16 * 3600_000 ? `That's ${spell(Math.round((b - a) / 60_000))}. Check AM and PM, or save again if it's right.` : "");
/** An end time earlier than the start means the next morning. */
export const spanFrom = (day: string, a: string, b: string): [number, number | null] => { const i = at(day, a); if (!b) return [i, null]; const o = at(day, b); return [i, o < i ? at(shiftDay(day, 1), b) : o]; };

/** What the office sends to one person's phone. */
export interface StubLine { label: string; amount: number }
export interface PayStub { id: string; payDate: string; start: string; end: string; hours: number; ot: number; gross: number; net: number; out: StubLine[]; yearGross: number; yearNet: number }
export interface Card {
  made: number; office: string; first: string; edits: "show" | "ask" | "off"; weekStarts: number;
  period: { start: string; end: string; payDate: string } | null; hours: boolean; rate: string;
  /** Jobs the office offers this person. An hourly amount is left out when rates are private. */
  jobs: { id: string; name: string; kind: "hourly" | "flat"; amount: number | null; color: string; open: boolean }[]; other: boolean; round: number;
  /** Not yet paid, for people the office pays without payroll. */
  owed: number | null;
  stubs: PayStub[]; notes: { id: string; title: string; text: string; at: number }[]; details: { label: string; value: string }[];
}
