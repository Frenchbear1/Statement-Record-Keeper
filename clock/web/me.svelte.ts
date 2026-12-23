/** This person's clock: what the phone knows, what is waiting to be sent, and the talk with the office. */
import { fromCode, fromPassword, openKey, seal, tidyCode, tidyUser, unb64, unseal, userTag } from "../shared/seal.ts";
import { paidOn, replay, replayFees, type Card, type Ev, type Stamped } from "../shared/shifts.ts";
import { keep } from "./device.ts";

interface Row { seq: number; id: string; who: "w" | "o"; at: number; box: string }
interface Mine { id: string; box: string; at: number; worker: string }
interface Session { token: string; worker: string; key: CryptoKey; first: string; office: string; salt: string; user: string }
interface Wrap { k: string; first: string; office: string }
export class Refused extends Error { constructor(readonly status: number, m: string) { super(m); } }

async function call<T>(path: string, body?: unknown, token = ""): Promise<T> {
  let r: Response;
  try { r = await fetch("/api/" + path, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000), cache: "no-store" }); }
  catch { throw new Refused(0, "No connection. Check the signal and try again."); }
  const v = await r.json().catch(() => ({ error: "The time clock isn't answering. Try again in a minute." })) as T & { error?: string };
  if (!r.ok) throw new Refused(r.status, v.error ?? "Something went wrong."); return v;
}
const about = (worker: string, by: string, id: string) => `ev|${worker}|${by}|${id}`;

class Me {
  ready = $state(false); s = $state.raw<Session | null>(null); card = $state.raw<Card | null>(null);
  evs = $state.raw<Stamped[]>([]); mine = $state.raw<(Mine & { ev: Ev })[]>([]);
  online = $state(true); fresh = $state(0); now = $state(Date.now());
  private rows: Row[] = []; private tag = ""; private skew = 0; private busy: Promise<void> | null = null; private again = false;
  shifts = $derived(replay([...this.evs, ...this.mine.map((m, i): Stamped => ({ id: m.id, seq: 1e12 + i, by: "w", at: m.at, ev: m.ev }))]));
  private all = $derived([...this.evs, ...this.mine.map((m, i): Stamped => ({ id: m.id, seq: 1e12 + i, by: "w", at: m.at, ev: m.ev }))]);
  fees = $derived(replayFees(this.all)); paid = $derived(paidOn(this.all));
  /** Counts a change that is still waiting for the office, so nobody is stuck until it answers. */
  on = $derived(this.shifts.findLast((s) => { const v = s.asked ?? s; return !v.gone && v.out === null; }) ?? null);

  /** The office's time, even when this phone's clock is set wrong. */
  time() { return Date.now() + this.skew; }
  tick() { this.now = this.time(); }

  async open() {
    const [s, rows, mine, card, skew, upTo] = await Promise.all([keep.get<Session>("session"), keep.get<Row[]>("rows"), keep.get<Mine[]>("mine"), keep.get<{ box: string; tag: string }>("card"), keep.get<number>("skew"), keep.get<number>("upTo")]);
    if (s) { this.skew = skew ?? 0; this.upTo = upTo ?? 0; await this.load(s, rows ?? [], mine ?? [], card); }
    this.tick(); this.ready = true; void this.sync();
  }
  private async load(s: Session, rows: Row[], mine: Mine[], card?: { box: string; tag: string }) {
    this.rows = rows; this.evs = await this.read(s, rows);
    this.others = mine.filter((m) => m.worker !== s.worker);
    this.mine = (await Promise.all(mine.filter((m) => m.worker === s.worker).map(async (m) => { try { return { ...m, ev: await unseal<Ev>(s.key, about(s.worker, "w", m.id), m.box) }; } catch { return null; } }))).filter((m) => m !== null);
    if (card) try { this.card = await unseal<Card>(s.key, `card|${s.worker}`, card.box); this.tag = card.tag; } catch { /* fetched again below */ }
    this.s = s;
  }
  private async read(s: Session, rows: Row[]): Promise<Stamped[]> {
    const out: Stamped[] = []; for (const r of rows) try { out.push({ id: r.id, seq: r.seq, by: r.who, at: r.at, ev: await unseal<Ev>(s.key, about(s.worker, r.who, r.id), r.box) }); } catch { /* not ours to read */ } return out;
  }
  /** Entries someone else made on this phone and couldn't send yet. They wait for that person to sign in again. */
  private others: Mine[] = [];
  private saveMine() { return keep.set({ mine: [...this.others, ...this.mine.map(({ id, box, at, worker }) => ({ id, box, at, worker }))] }); }

  /** Written to this phone first, then sent. A dead zone or a closed app loses nothing. */
  async act(ev: Ev) {
    const s = this.s!, id = crypto.randomUUID();
    this.mine = [...this.mine, { id, ev, at: this.time(), worker: s.worker, box: await seal(s.key, about(s.worker, "w", id), ev) }];
    await this.saveMine(); this.tick(); void this.sync();
  }
  sync(): Promise<void> { if (this.busy) { this.again = true; return this.busy; } this.busy = this.talk().finally(() => { this.busy = null; if (this.again) { this.again = false; void this.sync(); } }); return this.busy; }
  private async talk() {
    const s = this.s; if (!s) return;
    try {
      while (this.mine.length) {
        const send = this.mine.slice(0, 50), r = await call<{ now: number; events: { id: string; seq: number; at: number }[] }>("add", { events: send.map(({ id, box }) => ({ id, box })) }, s.token);
        const got = new Map(r.events.map((e) => [e.id, e])), kept = send.filter((m) => got.has(m.id)); if (!kept.length) break;
        const rows = kept.map((m): Row => ({ id: m.id, seq: got.get(m.id)!.seq, who: "w", at: got.get(m.id)!.at, box: m.box }));
        this.rows = [...this.rows, ...rows]; this.evs = [...this.evs, ...kept.map((m): Stamped => ({ id: m.id, seq: got.get(m.id)!.seq, at: got.get(m.id)!.at, by: "w", ev: m.ev }))];
        this.mine = this.mine.filter((m) => !got.has(m.id)); await keep.set({ rows: this.rows }); await this.saveMine();
      }
      for (let more = true; more; ) {
        // Boxes just sent may sit past ones still unread, so read on from the last unbroken place.
        const from = this.upTo, r = await call<{ now: number; tag: string; card: string | null; events: Row[] }>(`me?since=${from}&tag=${encodeURIComponent(this.tag)}`, undefined, s.token);
        this.skew = r.now - Date.now(); if (Math.abs(this.skew) < 5000) this.skew = 0;
        const have = new Set(this.rows.map((x) => x.id)), add = r.events.filter((x) => !have.has(x.id));
        if (r.events.length) this.upTo = r.events.at(-1)!.seq;
        if (add.length) { this.rows = [...this.rows, ...add]; this.evs = [...this.evs, ...(await this.read(s, add))]; }
        if (r.card) try { const c = await unseal<Card>(s.key, `card|${s.worker}`, r.card); if (!this.card || c.made >= this.card.made) { this.card = c; this.tag = r.tag; await keep.set({ card: { box: r.card, tag: r.tag } }); } } catch { /* wait for the next one */ }
        if (r.events.length) await keep.set({ rows: this.rows, upTo: this.upTo }); more = r.events.length >= 1000;
      }
      await keep.set({ skew: this.skew }); this.online = true; this.fresh = Date.now(); this.tick();
    } catch (e) { if (e instanceof Refused && e.status === 401) await this.forget(); else this.online = false; }
  }
  private upTo = 0;
  /** Clears this phone, except for anything not yet sent. */
  private async forget() { await keep.set({ session: undefined, rows: undefined, card: undefined, upTo: undefined }); Object.assign(this, { s: null, card: null, evs: [], mine: [], rows: [], tag: "", upTo: 0 }); }

  private async enter(token: string, worker: string, wrap: Wrap, salt: string, user: string) {
    const s: Session = { token, worker, key: await openKey(unb64(wrap.k)), first: wrap.first, office: wrap.office, salt, user };
    await keep.set({ session: s, rows: [], card: undefined, upTo: 0 }); Object.assign(this, { tag: "", upTo: 0, card: null });
    await this.load(s, [], (await keep.get<Mine[]>("mine")) ?? []);
  }
  private async salt() { const h = await call<{ salt: string; claimed: boolean }>("hello"); if (!h.claimed) throw new Refused(0, "The office hasn't turned on the time clock yet."); return h.salt; }

  /** Opens a one-time code, to greet the person before they choose a password. */
  async look(code: string) { const salt = await this.salt(), c = await fromCode(salt, tidyCode(code)), r = await call<{ worker: string; wrap: string }>("look", { code: c.auth }); return { salt, auth: c.auth, worker: r.worker, wrap: await unseal<Wrap>(c.lock, `invite|${r.worker}`, r.wrap) }; }
  async join(l: Awaited<ReturnType<Me["look"]>>, user: string, password: string) {
    const p = await fromPassword(l.salt, user, password);
    const r = await call<{ token: string }>("join", { code: l.auth, user: await userTag(l.salt, user), auth: p.auth, wrap: await seal(p.lock, `wrap|${l.worker}`, l.wrap) });
    await this.enter(r.token, l.worker, l.wrap, l.salt, tidyUser(user)); await this.act({ k: "hi", user: tidyUser(user) });
  }
  async signin(user: string, password: string) {
    const salt = await this.salt(), p = await fromPassword(salt, user, password), r = await call<{ token: string; worker: string; wrap: string }>("signin", { user: await userTag(salt, user), auth: p.auth });
    await this.enter(r.token, r.worker, await unseal<Wrap>(p.lock, `wrap|${r.worker}`, r.wrap), salt, tidyUser(user)); await this.sync();
  }
  async password(old: string, next: string) {
    const s = this.s!, a = await fromPassword(s.salt, s.user, old), b = await fromPassword(s.salt, s.user, next);
    // The key itself is fetched and re-locked, never shown: signing in with the old password proves it first.
    const r = await call<{ token: string; wrap: string }>("signin", { user: await userTag(s.salt, s.user), auth: a.auth }), w = await unseal<Wrap>(a.lock, `wrap|${s.worker}`, r.wrap);
    await call("signout", {}, r.token); await call("password", { old: a.auth, auth: b.auth, wrap: await seal(b.lock, `wrap|${s.worker}`, w) }, s.token);
  }
  async signout() { await this.sync(); if (this.mine.length) throw new Error("Some times haven't been sent yet. Get a signal first, then sign out."); await call("signout", {}, this.s!.token).catch(() => {}); await this.forget(); }
}
export const me = new Me();
