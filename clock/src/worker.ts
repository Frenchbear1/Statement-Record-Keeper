/**
 * The mailbox between the staff phones and the office computer.
 * It keeps sealed boxes in order, stamps when each arrived, and checks who may fetch them.
 * It has no key to any of them: names, times, pay and notes are unreadable here.
 * It belongs to whoever can put a setup code into its Cloudflare account. Until then it answers to nobody.
 * When the office asks, it also carries the books between its computers, sealed the same way:
 * each record is a box under a fingerprint, and only the newest box is kept.
 */
import { DurableObject } from "cloudflare:workers";

interface Env { SETUP_CODE?: string; OFFICE: DurableObjectNamespace<Office>; ASSETS: Fetcher; LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> } }
const DAY = 86_400_000;
class Stop extends Error { constructor(readonly status: number, message: string) { super(message); } }
const reply = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const hash = async (s: string) => { const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); };
/** Spaces, dashes and case don't matter in a code someone copied. */
const tidy = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const text = (v: unknown, max: number, min = 1): string => { if (typeof v !== "string" || v.length < min || v.length > max) throw new Stop(400, "That request was not understood."); return v; };

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    // Only this site's own pages may call from a browser.
    const origin = req.headers.get("origin"); if (origin && origin !== url.origin) return reply({ error: "Not allowed." }, 403);
    if (Number(req.headers.get("content-length") ?? 0) > 400_000) return reply({ error: "Too large." }, 413);
    // One place asking far more than an office ever would is turned away before it reaches anything.
    if (env.LIMIT && !(await env.LIMIT.limit({ key: req.headers.get("cf-connecting-ip") ?? "" }).catch(() => ({ success: true }))).success) return reply({ error: "Too many requests. Wait a minute and try again." }, 429);
    return env.OFFICE.get(env.OFFICE.idFromName("office")).fetch(req);
  },
} satisfies ExportedHandler<Env>;

type Row = Record<string, SqlStorageValue>;
export class Office extends DurableObject<Env> {
  /** Counts what each request reads and writes, for the office's usage page. */
  private opened: SqlStorageCursor<Row>[] = [];
  private sql = { exec: <T extends Row = Row>(q: string, ...a: SqlStorageValue[]) => { const c = this.ctx.storage.sql.exec<T>(q, ...a); this.opened.push(c as unknown as SqlStorageCursor<Row>); return c; } };
  private used = { day: "", requests: 0, read: 0, written: 0 }; private unsaved = 0; private tidied = 0;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workers(id TEXT PRIMARY KEY, user TEXT UNIQUE, auth TEXT, wrap TEXT, invite TEXT UNIQUE, inviteWrap TEXT, inviteEnds INTEGER, card TEXT, cardTag TEXT);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, worker TEXT NOT NULL, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, worker TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, box TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS by_worker ON events(worker, seq);
      CREATE TABLE IF NOT EXISTS books(tag TEXT PRIMARY KEY, seq INTEGER NOT NULL, box TEXT NOT NULL) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS books_seq ON books(seq);
      CREATE TABLE IF NOT EXISTS files(tag TEXT NOT NULL, part INTEGER NOT NULL, parts INTEGER NOT NULL, box TEXT NOT NULL, PRIMARY KEY(tag, part)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS joins(code TEXT PRIMARY KEY, wrap TEXT NOT NULL, ends INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS used(day TEXT PRIMARY KEY, requests INTEGER NOT NULL, read INTEGER NOT NULL, written INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries(k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);`);
  }
  private all<T = Row>(q: string, ...a: SqlStorageValue[]): T[] { return this.sql.exec(q, ...a).toArray() as T[]; }
  private setup() { return tidy(this.env.SETUP_CODE ?? ""); }
  private wipe() { for (const t of ["sessions", "events", "workers", "tries", "books", "files", "joins", "meta"]) this.sql.exec(`DELETE FROM ${t}`); }
  private meta(k: string) { return this.all<{ v: string }>("SELECT v FROM meta WHERE k=?", k)[0]?.v ?? ""; }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), path = url.pathname.slice(5);
    // A phone's calendar can't sign in, so its long private address is the key.
    const cal = /^calendar\/([A-Za-z0-9]{28})\.ics$/.exec(path);
    if (cal && (req.method === "GET" || req.method === "HEAD")) try {
      const ip = "cal:" + (await hash((req.headers.get("cf-connecting-ip") ?? "") + this.meta("salt"))).slice(0, 24); this.gate([ip]); const body = this.meta("cal");
      if (!body || (await hash(cal[1])) !== this.meta("calKey")) { this.miss([[ip, 10]]); return new Response("Not found.", { status: 404 }); }
      return new Response(req.method === "HEAD" ? null : body, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=3600", "x-robots-tag": "noindex", "x-content-type-options": "nosniff" } });
    } catch (e) { return new Response(e instanceof Stop ? e.message : "Try again.", { status: e instanceof Stop ? e.status : 500 }); } finally { this.count(); }
    try {
      const body = (req.method === "POST" ? await req.json().catch(() => { throw new Stop(400, "That request was not understood."); }) : {}) as Record<string, unknown>;
      return reply(await this.route(req.method + " " + path, body, url, req));
    } catch (e) { if (e instanceof Stop) return reply({ error: e.message }, e.status); return reply({ error: "Something went wrong. Try again." }, 500); } finally { this.count(); }
  }
  /** Cloudflare's free limits start over at midnight UTC, so the count does too. */
  private count() {
    const day = new Date().toISOString().slice(0, 10), u = this.used;
    if (u.day !== day) { const old = this.all<typeof u>("SELECT * FROM used WHERE day=?", day)[0]; this.used = old ? { ...old } : { day, requests: 0, read: 0, written: 0 }; this.unsaved = 0; }
    this.used.requests++; if (++this.unsaved >= 40) { this.unsaved = 0; this.sql.exec("DELETE FROM used WHERE day<>?", day); this.sql.exec("INSERT INTO used VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET requests=excluded.requests, read=excluded.read, written=excluded.written", day, this.used.requests, this.used.read, this.used.written); }
    for (const c of this.opened) { this.used.read += c.rowsRead; this.used.written += c.rowsWritten; } this.opened = [];
  }

  /** Wrong guesses make the next one wait longer: 5 free, then 30 seconds, doubling up to an hour. */
  private gate(keys: string[]) { const t = Date.now(); for (const k of keys) { const r = this.all<{ until: number }>("SELECT until FROM tries WHERE k=?", k)[0]; if (r && r.until > t) throw new Stop(429, `Too many tries. Wait ${Math.max(1, Math.ceil((r.until - t) / 60_000))} min and try again.`); } }
  private miss(keys: [string, number][]) {
    const t = Date.now(); this.sql.exec("DELETE FROM tries WHERE until<?", t - DAY);
    for (const [k, free] of keys) { const n = (this.all<{ n: number }>("SELECT n FROM tries WHERE k=?", k)[0]?.n ?? 0) + 1; this.sql.exec("INSERT INTO tries VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n, until=excluded.until", k, n, n < free ? t : t + Math.min(3_600_000, 30_000 * 2 ** (n - free))); }
  }
  private async session(worker: string) { const s = token(); this.sql.exec("INSERT INTO sessions VALUES(?,?,?)", await hash(s), worker, Date.now()); return s; }

  private async route(what: string, b: Record<string, unknown>, url: URL, req: Request): Promise<unknown> {
    const now = Date.now(), ip = "ip:" + (await hash((req.headers.get("cf-connecting-ip") ?? "") + this.meta("salt"))).slice(0, 24);
    if (what === "GET hello") return { app: "punch-in", claimed: !!this.meta("office"), ready: this.setup().length >= 16, salt: this.meta("salt"), now };
    if (what === "POST claim") {
      this.gate([ip, "claim"]);
      if (this.setup().length < 16) throw new Stop(403, "Punch In has no setup code yet. In Cloudflare, open punch-in, Settings, and add SETUP_CODE under Variables and Secrets near the top, not the ones under Build. Choose Deploy there, wait half a minute, then connect again.");
      // Both sides are hashed first, so the time this takes says nothing about how close a guess was.
      if (typeof b.setup !== "string" || (await hash(tidy(b.setup.slice(0, 200)))) !== (await hash(this.setup()))) { this.miss([[ip, 5], ["claim", 30]]); throw new Stop(403, "That setup code doesn't match the one in Cloudflare. Check that all of it was pasted, and that SETUP_CODE is spelled the same."); }
      const h = await hash(text(b.token, 100, 40)), salt = token();
      // Whoever holds the code runs the Cloudflare account, so they can take the clock back. It starts empty.
      if (this.meta("office")) { if (b.take !== true) throw new Stop(409, "This time clock already belongs to another copy of Backbone."); this.wipe(); }
      this.sql.exec("INSERT INTO meta VALUES('office',?),('salt',?)", h, salt); return { salt };
    }
    if (what === "POST look" || what === "POST join") {
      this.gate([ip]); const h = await hash(text(b.code, 100, 40));
      const w = this.all<{ id: string; inviteWrap: string }>("SELECT id, inviteWrap FROM workers WHERE invite=? AND inviteEnds>?", h, now)[0];
      if (!w) { this.miss([[ip, 8]]); throw new Stop(404, "That code isn't right, or it was already used. Ask the office for a new one."); }
      if (what === "POST look") return { worker: w.id, wrap: w.inviteWrap };
      const user = text(b.user, 100, 40), auth = await hash(text(b.auth, 100, 40)), wrap = text(b.wrap, 400);
      if (this.all("SELECT 1 FROM workers WHERE user=? AND id<>?", user, w.id).length) throw new Stop(409, "Someone here already uses that username. Try another.");
      if (!this.all("SELECT 1 FROM workers WHERE id=? AND invite=?", w.id, h).length) throw new Stop(404, "That code was already used.");
      // A code works once. Using it also signs out every phone this person used before.
      this.sql.exec("UPDATE workers SET user=?, auth=?, wrap=?, invite=NULL, inviteWrap=NULL, inviteEnds=NULL WHERE id=?", user, auth, wrap, w.id);
      this.sql.exec("DELETE FROM sessions WHERE worker=?", w.id);
      return { token: await this.session(w.id), worker: w.id };
    }
    if (what === "POST signin") {
      const user = text(b.user, 100, 40), u = "u:" + user; this.gate([ip, u]);
      const w = this.all<{ id: string; auth: string; wrap: string }>("SELECT id, auth, wrap FROM workers WHERE user=?", user)[0], h = await hash(text(b.auth, 100, 40));
      if (!w || w.auth !== h) { this.miss([[ip, 15], [u, 5]]); throw new Stop(401, "That username and password don't match."); }
      this.sql.exec("DELETE FROM tries WHERE k=?", u);
      return { token: await this.session(w.id), worker: w.id, wrap: w.wrap };
    }

    // Another of the office's computers. The code is long and random, works once, and opens the wrap only on that computer.
    if (what === "POST computer") {
      this.gate([ip]); const h = await hash(text(b.code, 100, 40)), j = this.all<{ wrap: string }>("SELECT wrap FROM joins WHERE code=? AND ends>?", h, now)[0];
      if (!j) { this.miss([[ip, 8]]); throw new Stop(404, "That code isn't right, or it was already used. Make a new one on the other computer."); }
      this.sql.exec("DELETE FROM joins WHERE code=? OR ends<?", h, now); return { wrap: j.wrap };
    }

    const who = await hash((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
    if (what.includes(" office")) {
      if (!this.meta("office") || who !== this.meta("office")) { this.gate([ip]); this.miss([[ip, 15]]); throw new Stop(401, "This copy of Backbone isn't connected to the time clock."); }
      return this.office(what.replace(" office", " "), b, url, now);
    }
    const s = this.all<{ worker: string; seen: number }>("SELECT worker, seen FROM sessions WHERE hash=?", who)[0];
    if (!s || s.seen < now - 180 * DAY) throw new Stop(401, "Please sign in again.");
    if (s.seen < now - 60_000) this.sql.exec("UPDATE sessions SET seen=? WHERE hash=?", now, who);
    const me = s.worker;
    if (what === "GET me") {
      const w = this.all<{ card: string | null; cardTag: string | null }>("SELECT card, cardTag FROM workers WHERE id=?", me)[0], tag = w?.cardTag ?? "";
      return { now, tag, card: tag && tag !== url.searchParams.get("tag") ? w!.card : null, events: this.since(url, me) };
    }
    if (what === "POST add") return { now, events: this.add(b.events, me, "w", now) };
    if (what === "POST signout") { this.sql.exec("DELETE FROM sessions WHERE hash=?", who); return {}; }
    if (what === "POST password") {
      this.gate(["p:" + me]); const w = this.all<{ auth: string }>("SELECT auth FROM workers WHERE id=?", me)[0];
      if (w?.auth !== (await hash(text(b.old, 100, 40)))) { this.miss([["p:" + me, 5]]); throw new Stop(403, "The current password isn't right."); }
      this.sql.exec("UPDATE workers SET auth=?, wrap=? WHERE id=?", await hash(text(b.auth, 100, 40)), text(b.wrap, 400), me);
      this.sql.exec("DELETE FROM sessions WHERE worker=? AND hash<>?", me, who); return {};
    }
    throw new Stop(404, "Not found.");
  }

  private since(url: URL, worker = "") {
    const n = Number(url.searchParams.get("since") ?? 0) || 0;
    return worker ? this.all("SELECT seq,id,who,at,box FROM events WHERE worker=? AND seq>? ORDER BY seq LIMIT 1000", worker, n) : this.all("SELECT seq,id,worker,who,at,box FROM events WHERE seq>? ORDER BY seq LIMIT 1000", n);
  }
  /** Each event is kept once, however many times a phone sends it. */
  private add(list: unknown, worker: string, by: "w" | "o", now: number) {
    if (!Array.isArray(list) || list.length > 100) throw new Stop(400, "That request was not understood.");
    if (this.all<{ n: number }>("SELECT count(*) n FROM events WHERE worker=? AND at>?", worker, now - DAY)[0].n + list.length > 600) throw new Stop(429, "Too many changes today.");
    return list.map((e: { id: unknown; box: unknown }) => {
      const id = text(e?.id, 40, 16), box = text(e?.box, 4000);
      const old = this.all<{ seq: number; at: number; worker: string }>("SELECT seq, at, worker FROM events WHERE id=?", id)[0];
      if (old) { if (old.worker !== worker) throw new Stop(409, "That was already used."); return { id, seq: old.seq, at: old.at }; }
      this.sql.exec("INSERT INTO events(id,worker,who,at,box) VALUES(?,?,?,?,?)", id, worker, by, now, box);
      return { id, seq: this.all<{ seq: number }>("SELECT seq FROM events WHERE id=?", id)[0].seq, at: now };
    });
  }

  private office(what: string, b: Record<string, unknown>, url: URL, now: number): unknown {
    if (what === "GET ") {
      const events = this.since(url);
      // The office computer has its own copy of everything it has fetched. Old boxes don't linger here.
      // Looked for once an hour: this reads the whole list, and the office asks every few seconds.
      if (now - this.tidied > 3_600_000) { this.tidied = now; if (!events.length) this.sql.exec("DELETE FROM events WHERE at<?", now - 400 * DAY); this.sql.exec("DELETE FROM sessions WHERE seen<?", now - 180 * DAY); }
      return { now, events, workers: this.all("SELECT w.id, w.user IS NOT NULL joined, w.inviteEnds invited, w.cardTag tag, (SELECT max(seen) FROM sessions s WHERE s.worker=w.id) seen, (SELECT count(*) FROM sessions s WHERE s.worker=w.id) phones FROM workers w") };
    }
    // Due dates for the office's own phones: titles and days, never amounts. Empty turns it off.
    if (what === "POST /calendar") return this.calendar(b);
    if (what === "GET /usage") return { ...this.used, stored: this.ctx.storage.sql.databaseSize };
    // The office gives the clock up: every phone is signed out. Connecting again takes the setup code.
    if (what === "POST /reset") { this.wipe(); return {}; }
    if (what.includes(" /books") || what.includes(" /file") || what === "POST /computer") return this.books(what, b, url, now);
    const id = text(b.worker, 60, 8);
    if (what === "POST /invite") {
      const h = text(b.code, 80, 40), ends = now + 7 * DAY;
      this.sql.exec("INSERT INTO workers(id,invite,inviteWrap,inviteEnds) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET invite=excluded.invite, inviteWrap=excluded.inviteWrap, inviteEnds=excluded.inviteEnds", id, h, text(b.wrap, 2000), ends);
      return { ends };
    }
    if (what === "POST /cancel") { this.sql.exec("UPDATE workers SET invite=NULL, inviteWrap=NULL, inviteEnds=NULL WHERE id=?", id); return {}; }
    if (what === "POST /card") { this.sql.exec("UPDATE workers SET card=?, cardTag=? WHERE id=?", text(b.card, 300_000), text(b.tag, 80), id); return {}; }
    if (what === "POST /add") return { now, events: this.add(b.events, id, "o", now) };
    if (what === "POST /signout") { this.sql.exec("DELETE FROM sessions WHERE worker=?", id); return {}; }
    if (what === "POST /remove") { for (const q of ["DELETE FROM sessions WHERE worker=?", "DELETE FROM events WHERE worker=?", "DELETE FROM workers WHERE id=?"]) this.sql.exec(q, id); return {}; }
    throw new Stop(404, "Not found.");
  }

  private async calendar(b: Record<string, unknown>) {
    if (b.ics === "") { this.sql.exec("DELETE FROM meta WHERE k IN ('cal','calKey')"); return {}; }
    const ics = text(b.ics, 200_000), key = text(b.key, 28, 28); if (!ics.startsWith("BEGIN:VCALENDAR") || !/^[A-Za-z0-9]+$/.test(key)) throw new Stop(400, "That request was not understood.");
    for (const [k, v] of [["cal", ics], ["calKey", await hash(key)]]) this.sql.exec("INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v); return {};
  }

  private books(what: string, b: Record<string, unknown>, url: URL, now: number): unknown {
    const label = (v: unknown) => { const t = text(v, 40, 40); if (!/^[0-9a-f]+$/.test(t)) throw new Stop(400, "That request was not understood."); return t; }, whole = (v: unknown, max: number) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw new Stop(400, "That request was not understood."); return n; };
    if (what === "GET /books") {
      const rows: Row[] = []; let size = 0, more = false;
      for (const r of this.sql.exec("SELECT seq,tag,box FROM books WHERE seq>? ORDER BY seq LIMIT 2000", whole(url.searchParams.get("after") ?? 0, Number.MAX_SAFE_INTEGER))) { size += (r.box as string).length + 80; if (rows.length && size > 3_000_000) { more = true; break; } rows.push(r); }
      return { rows, more: more || rows.length === 2000 };
    }
    if (what === "POST /books") {
      if (!Array.isArray(b.rows) || b.rows.length > 500) throw new Stop(400, "That request was not understood.");
      let n = this.all<{ n: number }>("SELECT coalesce(max(seq),0) n FROM books")[0].n;
      for (const r of b.rows as { tag: unknown; box: unknown }[]) this.sql.exec("INSERT INTO books VALUES(?,?,?) ON CONFLICT(tag) DO UPDATE SET seq=excluded.seq, box=excluded.box", label(r?.tag), ++n, text(r?.box, 390_000));
      return { top: n };
    }
    if (what === "POST /books/clear") { for (const t of ["books", "files", "joins"]) this.sql.exec(`DELETE FROM ${t}`); return {}; }
    if (what === "GET /files") return { tags: this.all<{ tag: string }>("SELECT tag FROM files WHERE tag>? GROUP BY tag HAVING count(*)=max(parts) ORDER BY tag LIMIT 5000", url.searchParams.get("after") ?? "").map((r) => r.tag) };
    if (what === "GET /file") { const r = this.all<{ parts: number; box: string }>("SELECT parts, box FROM files WHERE tag=? AND part=?", label(url.searchParams.get("tag")), whole(url.searchParams.get("part"), 999))[0]; if (!r) throw new Stop(404, "Not found."); return r; }
    if (what === "POST /file") { const parts = whole(b.parts, 1000), part = whole(b.part, 999); if (part >= parts) throw new Stop(400, "That request was not understood."); this.sql.exec("INSERT INTO files VALUES(?,?,?,?) ON CONFLICT(tag, part) DO UPDATE SET parts=excluded.parts, box=excluded.box", label(b.tag), part, parts, text(b.box, 390_000)); return {}; }
    if (what === "POST /computer") { const ends = now + 3_600_000; this.sql.exec("DELETE FROM joins WHERE ends<?", now); this.sql.exec("INSERT INTO joins VALUES(?,?,?)", text(b.code, 80, 40), text(b.wrap, 4000), ends); return { ends }; }
    throw new Stop(404, "Not found.");
  }
}
