import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";
import { b64, fromCode, fromPassword, newCode, openKey, print, random, seal, showCode, tidyCode, unb64, unseal, userTag } from "../shared/seal.ts";
import { at, minutes, replay, spanFrom, tally, wrong, type Ev, type Stamped } from "../shared/shifts.ts";

const H = 3600_000, t0 = at("2026-12-14", "08:00");
const say = (l: [("w" | "o"), Ev, number?][]): Stamped[] => l.map(([by, ev, when], i) => ({ id: "e" + i, seq: i + 1, by, at: when ?? ("t" in ev ? ev.t : t0 + 10 * H), ev }));
describe("hours", () => {
  it("adds up a day and keeps the button's own times through every edit", () => {
    const l: [("w" | "o"), Ev][] = [["w", { k: "in", s: "a", t: t0 }], ["w", { k: "out", s: "a", t: t0 + 8 * H }]];
    let [s] = replay(say(l)); expect([minutes(s), s.review]).toEqual([480, false]);
    l.push(["w", { k: "fix", s: "a", in: t0 - H, out: t0 + 8 * H, why: "Forgot" }]); [s] = replay(say(l));
    expect([minutes(s), s.review, s.real.in, s.log[0].from!.in]).toEqual([540, true, t0, t0]);
    [s] = replay(say([...l, ["o", { k: "back", s: "a" }]])); expect([minutes(s), s.review]).toEqual([480, false]);
    [s] = replay(say([...l, ["o", { k: "ok", s: "a" }]])); expect([minutes(s), s.review, s.log.length]).toEqual([540, false, 2]);
  });
  it("two edits in a row go back to where the office last agreed", () => {
    const [s] = replay(say([["w", { k: "in", s: "a", t: t0 }], ["w", { k: "out", s: "a", t: t0 + H }], ["w", { k: "fix", s: "a", in: t0 - H, out: t0 + H, why: "x" }], ["w", { k: "fix", s: "a", in: t0 - 2 * H, out: t0 + H, why: "x" }], ["o", { k: "back", s: "a" }]]));
    expect(minutes(s)).toBe(60);
  });
  it("when the office must approve, nothing counts until it does", () => {
    const l: [("w" | "o"), Ev][] = [["w", { k: "fix", s: "a", in: t0, out: t0 + H, why: "x", ask: true }]];
    expect(replay(say(l))[0]).toMatchObject({ gone: true, review: true }); expect(tally(replay(say(l)), "2026-12-13", "2026-12-19", 0).regular).toBe(0);
    expect(tally(replay(say([...l, ["o", { k: "ok", s: "a" }]])), "2026-12-13", "2026-12-19", 0).regular).toBe(60);
    expect(replay(say([...l, ["o", { k: "back", s: "a" }]]))[0].gone).toBe(true);
  });
  it("a phone cannot answer for the office", () => { const [s] = replay(say([["w", { k: "in", s: "a", t: t0 }], ["w", { k: "fix", s: "a", in: t0 - H, out: null, why: "x" }], ["w", { k: "ok", s: "a" }], ["w", { k: "set", s: "a", in: t0 - 5 * H, out: null, why: "" }]])); expect([s.review, s.in]).toEqual([true, t0 - H]); });
  it("flags a clock-in that shows up late", () => { expect(replay(say([["w", { k: "in", s: "a", t: t0 }, t0 + 3 * H]]))[0]).toMatchObject({ review: true, in: t0 }); expect(replay(say([["w", { k: "in", s: "a", t: t0 }, t0 + 60_000]]))[0].review).toBe(false); });
  it("counts overtime past 40 hours by work week, not by pay period", () => {
    const l: [("w" | "o"), Ev][] = ["14", "15", "16", "17", "18", "21"].flatMap((d) => { const i = at("2026-12-" + d, "08:00"); return [["w", { k: "in", s: d, t: i }], ["w", { k: "out", s: d, t: i + 9 * H }]] as [("w" | "o"), Ev][]; });
    const t = tally(replay(say(l)), "2026-12-13", "2026-12-26", 0); expect([t.regular, t.overtime]).toEqual([(40 + 9) * 60, 5 * 60]);
    const late = tally(replay(say(l)), "2026-12-18", "2026-12-26", 0); expect([late.regular, late.overtime]).toEqual([(4 + 9) * 60, 5 * 60]);
  });
  it("catches impossible times", () => {
    const s = replay(say([["w", { k: "in", s: "a", t: t0 }], ["w", { k: "out", s: "a", t: t0 + H }]])), now = t0 + 30 * H;
    expect(wrong(s, "", t0 + H / 2, t0 + 2 * H, now)).toMatch(/overlaps/); expect(wrong(s, "a", t0, t0 + 2 * H, now)).toBe(""); expect(wrong(s, "", t0 + 40 * H, null, now)).toMatch(/happened/);
    const [a, b] = spanFrom("2026-12-14", "22:00", "06:00"); expect(b! - a).toBe(8 * H);
  });
});
it("codes survive being read aloud", () => { const c = newCode(); expect(tidyCode(" " + showCode(c).toLowerCase() + " ")).toBe(c); });

describe("the mailbox", () => {
  let w: Unstable_DevWorker, salt = ""; const office = b64(random(32));
  const go = async (path: string, body?: unknown, token = "", extra: Record<string, string> = {}) => { const r = await w.fetch("/api/" + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: "Bearer " + token, "cf-connecting-ip": "1.1.1.1", ...extra }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: (await r.json()) as any }; };
  const invite = async (worker: string, k = b64(random(32))) => { const code = newCode(), c = await fromCode(salt, code); await go("office/invite", { worker, code: await print(c.auth), wrap: await seal(c.lock, `invite|${worker}`, { k, first: "Pat", office: "Example" }) }, office); return { code, k }; };
  const join = async (worker: string, user: string, pass: string, ip = "2.2.2.2") => { const { code, k } = await invite(worker), c = await fromCode(salt, code), look = await go("look", { code: c.auth }, "", { "cf-connecting-ip": ip }), wrap = await unseal<{ k: string }>(c.lock, `invite|${worker}`, look.body.wrap); expect(wrap.k).toBe(k); const p = await fromPassword(salt, user, pass), send = { code: c.auth, user: await userTag(salt, user), auth: p.auth, wrap: await seal(p.lock, `wrap|${worker}`, wrap) }; return { r: await go("join", send, "", { "cf-connecting-ip": ip }), send, k }; };
  beforeAll(async () => { w = await unstable_dev("src/worker.ts", { config: "wrangler.jsonc", vars: { SETUP_CODE: "TEST-CODE TEST-CODE 1234" }, local: true, persistTo: mkdtempSync(path(tmpdir(), "clock-")), experimental: { disableExperimentalWarning: true }, logLevel: "error" }); });
  afterAll(() => w?.stop());

  it("belongs to the first office that claims it, and no one after", async () => {
    expect((await go("hello")).body.claimed).toBe(false); const r = await go("claim", { token: office, setup: "test code test code 1234" }); salt = r.body.salt; expect(salt.length).toBeGreaterThan(40);
    expect((await go("claim", { token: b64(random(32)), setup: "test code test code 1234" })).status).toBe(409); expect((await go("office?since=0", undefined, "wrong", { "cf-connecting-ip": "9.9.9.9" })).status).toBe(401);
  });
  it("carries a whole day from phone to office, sealed, and back to a new phone", async () => {
    const id = "worker-0001", { r, k } = await join(id, "Pat", "correct horse"), key = await openKey(unb64(k)); expect(r.status).toBe(200);
    const eid = crypto.randomUUID(), box = await seal(key, `ev|${id}|w|${eid}`, { k: "in", s: "s1", t: Date.now() });
    const a = await go("add", { events: [{ id: eid, box }] }, r.body.token), b = await go("add", { events: [{ id: eid, box }] }, r.body.token); expect(b.body.events[0].seq).toBe(a.body.events[0].seq);
    const all = await go("office?since=0", undefined, office); expect(all.body.events).toHaveLength(1); expect(await unseal(key, `ev|${id}|w|${eid}`, all.body.events[0].box)).toMatchObject({ k: "in" });
    await expect(unseal(key, `ev|worker-0002|w|${eid}`, all.body.events[0].box)).rejects.toThrow();
    // nothing readable passes through
    expect(JSON.stringify(all.body)).not.toMatch(/Pat|Example|"in"/);
    const p = await fromPassword(salt, "  PAT ", "correct horse"), s = await go("signin", { user: await userTag(salt, "pat"), auth: p.auth }); expect((await unseal<{ k: string }>(p.lock, `wrap|${id}`, s.body.wrap)).k).toBe(k);
    expect((await go("me?since=0", undefined, s.body.token)).body.events).toHaveLength(1);
  });
  it("a code works once, a username belongs to one person, and people see only their own", async () => {
    const two = await join("worker-0002", "Sam", "battery staple"); expect(two.r.status).toBe(200); expect((await go("join", two.send)).status).toBe(404);
    expect((await join("worker-0003", "sam", "something else")).r.status).toBe(409);
    expect((await go("me?since=0", undefined, two.r.body.token)).body.events).toHaveLength(0); expect((await go("office?since=0", undefined, two.r.body.token)).status).toBe(401);
  });
  it("a new code replaces a lost password and signs out the old phone", async () => { const one = await join("worker-0004", "Lee", "first password"), two = await join("worker-0004", "Lee", "second password"); expect((await go("me", undefined, one.r.body.token)).status).toBe(401); expect((await go("me", undefined, two.r.body.token)).status).toBe(200); await go("office/signout", { worker: "worker-0004" }, office); expect((await go("me", undefined, two.r.body.token)).status).toBe(401); });
  it("slows down guessing", async () => { const u = await userTag(salt, "Pat"); let last = 0; for (let i = 0; i < 7; i++) last = (await go("signin", { user: u, auth: b64(random(32)) }, "", { "cf-connecting-ip": "3.3.3." + i })).status; expect(last).toBe(429); });
  it("answers only to someone who holds the setup code", async () => {
    await go("office/reset", {}, office); const mine = b64(random(32)); expect((await go("hello")).body).toMatchObject({ claimed: false, ready: true });
    for (const setup of [undefined, "", "wrong code wrong 1234", "TESTCODETESTCODE123"]) expect((await go("claim", { token: mine, setup }, "", { "cf-connecting-ip": "7.7.7.7" })).status).toBe(403);
    expect((await go("hello")).body.claimed).toBe(false); expect((await go("claim", { token: office, setup: "test-code-test-code-1234" })).status).toBe(200);
    let last = 0; await go("office/reset", {}, office); for (let i = 0; i < 8; i++) last = (await go("claim", { token: mine, setup: "guess" + i }, "", { "cf-connecting-ip": "7.7.7.8" })).status; expect(last).toBe(429); expect((await go("claim", { token: office, setup: "TEST-CODE TEST-CODE 1234" })).status).toBe(200);
  });
  it("lets the holder of the setup code take the clock back, and nobody else", async () => {
    const thief = b64(random(32)), setup = "TEST-CODE TEST-CODE 1234"; await go("office/reset", {}, office); await go("claim", { token: thief, setup });
    expect((await go("claim", { token: office, setup })).status).toBe(409); expect((await go("claim", { token: office, setup: "nope", take: true }, "", { "cf-connecting-ip": "7.7.7.9" })).status).toBe(403); expect((await go("office/state", undefined, office)).status).toBe(401);
    expect((await go("claim", { token: office, setup, take: true })).status).toBe(200); expect((await go("office/reset", {}, thief)).status).toBe(401);
  });
  it("serves the due dates only at their private address", async () => {
    const key = "Ab3".repeat(9) + "Z", ics = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", get = (k: string) => w.fetch(`/api/calendar/${k}.ics`, { headers: { "cf-connecting-ip": "8.8.4.4" } });
    expect((await go("office/calendar", { key, ics })).status).toBe(401); expect((await go("office/calendar", { key, ics: "<html>" }, office)).status).toBe(400); expect((await go("office/calendar", { key, ics }, office)).status).toBe(200);
    const r = await get(key); expect(r.headers.get("content-type")).toMatch(/text\/calendar/); expect(await r.text()).toBe(ics); expect((await get("x".repeat(28))).status).toBe(404); await go("office/calendar", { key: "", ics: "" }, office); expect((await get(key)).status).toBe(404);
  });
  it("says how much of the free plan is used", async () => {
    const a = (await go("office/usage", undefined, office)).body; for (let i = 0; i < 45; i++) await go("hello"); const b = (await go("office/usage", undefined, office)).body;
    expect(b.requests - a.requests).toBeGreaterThanOrEqual(45); expect(b.stored).toBeGreaterThan(4096); expect(b.read).toBeGreaterThan(a.read); expect(b.written).toBeGreaterThan(0); expect(b.day).toMatch(/^\d{4}-\d\d-\d\d$/); expect((await go("office/usage")).status).toBe(401);
  });
  it("carries the books only for the office, and hands each computer code out once", async () => {
    const mine = office, tag = "a".repeat(40), code = b64(random(32));
    for (const p of ["office/books?after=0", "office/files", "office/file?tag=" + tag + "&part=0"]) expect((await go(p, undefined, "wrong", { "cf-connecting-ip": "9.9.9.1" })).status).toBe(401);
    expect((await go("office/books", { rows: [{ tag, box: "one" }, { tag: "b".repeat(40), box: "two" }] }, mine)).status).toBe(200); await go("office/books", { rows: [{ tag, box: "three" }] }, mine);
    expect((await go("office/books?after=0", undefined, mine)).body.rows.map((r: { box: string }) => r.box)).toEqual(["two", "three"]); expect((await go("office/books", { rows: [{ tag: "DROP TABLE", box: "x" }] }, mine)).status).toBe(400);
    expect((await go("computer", { code }, "", { "cf-connecting-ip": "9.9.9.2" })).status).toBe(404);
  });
  it("can be given up, and then belongs to whoever connects next", async () => {
    expect((await go("office/reset", {}, "wrong", { "cf-connecting-ip": "8.8.8.8" })).status).toBe(401); expect((await go("hello")).body.claimed).toBe(true);
    const p = await join("worker-0009", "Kim", "some password"); expect((await go("office/reset", {}, office)).status).toBe(200);
    expect((await go("me", undefined, p.r.body.token)).status).toBe(401); expect((await go("hello")).body).toMatchObject({ claimed: false, salt: "" }); expect((await go("claim", { token: b64(random(32)), setup: "test code test code 1234" })).status).toBe(200);
  });
  it("refuses other websites", async () => { expect((await go("hello", undefined, "", { origin: "https://evil.example" })).status).toBe(403); });
});

import { earned, paidOn, replayFees } from "../shared/shifts.ts";
describe("jobs and fees", () => {
  const fee = (s: string, amount: number, more: object = {}): Ev => ({ k: "fee", s, t: t0, name: "Cleaning", amount, note: "", ...more });
  it("counts an exact preset at once and holds anything else for the office", () => {
    const l: [("w" | "o"), Ev][] = [["w", fee("a", 6000, { job: "j", sure: true })], ["w", fee("b", 9000, { ask: true })]]; let f = replayFees(say(l));
    expect(f.map((x) => [x.gone, x.review])).toEqual([[false, false], [true, true]]);
    f = replayFees(say([...l, ["o", { k: "ok", s: "b" }]])); expect(f.map((x) => x.gone)).toEqual([false, false]);
    f = replayFees(say([...l, ["o", { k: "back", s: "b" }], ["w", { k: "ok", s: "b" }], ["o", { k: "cut", s: "a" }]])); expect(f.map((x) => x.gone)).toEqual([true, true]); expect(replay(say(l))).toEqual([]);
  });
  it("a changed fee can go back to what it was", () => { const f = replayFees(say([["w", fee("a", 6000, { sure: true })], ["w", fee("a", 8000)], ["o", { k: "back", s: "a" }]])); expect([f[0].amount, f[0].review, f[0].log.length]).toEqual([6000, false, 3]); });
  it("pays job rates and fees, and raises overtime by their share", () => {
    const l: [("w" | "o"), Ev][] = ["14", "15", "16", "17", "18"].flatMap((d) => { const i = at("2026-12-" + d, "08:00"); return [["w", { k: "in", s: d, t: i, job: d === "14" ? "j" : undefined }], ["w", { k: "out", s: d, t: i + 10 * H }]] as [("w" | "o"), Ev][]; });
    const s = replay(say(l)), e = earned(s, replayFees(say([["w", fee("a", 10000, { sure: true })]])), "2026-12-13", "2026-12-26", 0, 2000, new Map([["j", 2500]]));
    // 10 h at $5 more = $50, a $100 fee; $150 over 50 h is $3 an hour, half of it on 10 overtime hours = $15
    expect(e).toEqual({ fees: 10000, extra: 5000, otExtra: 1500 });
  });
  it("rounds only finished times, to the nearest step", () => { const s = replay(say([["w", { k: "in", s: "a", t: at("2026-12-14", "08:07") }], ["w", { k: "out", s: "a", t: at("2026-12-14", "17:08") }]])); expect([1, 5, 15].map((r) => minutes(s[0], 0, r))).toEqual([541, 545, 555]); });
  it("remembers what was paid", () => { expect([...paidOn(say([["w", { k: "paid", s: "x", t: 1, amount: 5, items: ["q"] }], ["o", { k: "paid", s: "y", t: 2, amount: 5, items: ["a", "b"] }]])).keys()]).toEqual(["a", "b"]); });
});

import { tooLong } from "../shared/shifts.ts";
describe("things that could change someone's pay", () => {
  const D = "2026-12-21", two = (a: string, b: string, c: string, d: string): [("w" | "o"), Ev][] => [["w", { k: "in", s: "a", t: at(D, a) }], ["w", { k: "in", s: "b", t: at(D, c) }], ["w", { k: "out", s: "b", t: at(D, d) }], ["w", { k: "out", s: "a", t: at(D, b) }]];
  it("flags a time that hadn't come yet, and can put it back to when it arrived", () => {
    const now = at(D, "13:00"), l: [("w" | "o"), Ev, number?][] = [["w", { k: "in", s: "a", t: at(D, "09:00") }], ["w", { k: "out", s: "a", t: now + 4 * H }, now]], [s] = replay(say(l));
    expect([s.review, minutes(s), s.log[0].what]).toEqual([true, 480, "ahead"]); expect(minutes(replay(say([...l, ["o", { k: "back", s: "a" }]]))[0])).toBe(240); expect(minutes(replay(say([...l, ["o", { k: "ok", s: "a" }]]))[0])).toBe(480);
    expect(replay(say([["w", { k: "in", s: "a", t: now + 60_000 }, now]]))[0].review).toBe(false);
  });
  it("marks the shorter of two shifts at the same time, until one is gone", () => {
    const l = two("08:00", "12:00", "08:05", "12:00"); expect(replay(say(l)).map((s) => s.over)).toEqual([null, "a"]); expect(replay(say([...l, ["o", { k: "cut", s: "b", why: "" }]])).map((s) => s.over)).toEqual([null, null]);
    expect(replay(say(two("08:00", "12:00", "12:00", "13:00"))).map((s) => s.over)).toEqual([null, null]);
  });
  it("an answer counts only for the change the office was looking at", () => {
    const fix = (h: string): Ev => ({ k: "fix", s: "a", in: at(D, h), out: at(D, "12:00"), why: "x", ask: true }), l: [("w" | "o"), Ev][] = [["w", { k: "in", s: "a", t: at(D, "08:00") }], ["w", { k: "out", s: "a", t: at(D, "12:00") }], ["w", fix("07:30")], ["w", fix("03:00")]];
    const [s] = replay(say([...l, ["o", { k: "ok", s: "a", of: "e2" }]])); expect([minutes(s), s.review, s.last]).toEqual([240, true, "e3"]); expect(minutes(replay(say([...l, ["o", { k: "ok", s: "a", of: "e3" }]]))[0])).toBe(540); expect(minutes(replay(say([...l, ["o", { k: "ok", s: "a" }]]))[0])).toBe(540);
    const f = (amount: number): Ev => ({ k: "fee", s: "f", t: t0, name: "x", amount, note: "", ask: true }); expect(replayFees(say([["w", f(100)], ["w", f(900)], ["o", { k: "ok", s: "f", of: "e0" }]]))[0]).toMatchObject({ gone: true, review: true });
  });
  it("splits an overnight shift where the work week turns", () => {
    const day = (d: string, h = 8): [("w" | "o"), Ev][] => [["w", { k: "in", s: d, t: at("2026-12-" + d, "08:00") }], ["w", { k: "out", s: d, t: at("2026-12-" + d, "08:00") + h * H }]], night: [("w" | "o"), Ev][] = [["w", { k: "in", s: "n", t: at("2026-12-19", "22:00") }], ["w", { k: "out", s: "n", t: at("2026-12-20", "06:00") }]];
    const a = tally(replay(say([...["14", "15", "16", "17"].flatMap((d) => day(d, 9.5)), ...night])), "2026-12-13", "2026-12-19", 0); expect([a.regular, a.overtime, a.days.get("2026-12-19")]).toEqual([46 * 60, 0, 480]);
    const s = replay(say([...night, ...["21", "22", "23", "24", "25"].flatMap((d) => day(d))])), b = tally(s, "2026-12-13", "2026-12-26", 0); expect([b.regular, b.overtime]).toEqual([42 * 60, 6 * 60]);
    // $100 in the second week over its 46 hours, half of that on 6 overtime hours
    expect(earned(s, replayFees(say([["w", { k: "fee", s: "f", t: at("2026-12-22", "12:00"), name: "x", amount: 10000, note: "", sure: true }]])), "2026-12-13", "2026-12-26", 0, 2000, new Map())).toEqual({ fees: 10000, extra: 0, otExtra: 652 });
  });
  it("asks about times that look like a slip", () => { const [a, b] = spanFrom(D, "09:00", "09:00"); expect(wrong([], "", a, b, a + 48 * H)).toMatch(/after the start/); const [c, d] = spanFrom(D, "09:00", "05:00"); expect(tooLong(c, d)).toMatch(/20 h/); expect(tooLong(c, c + 12 * H)).toBe(""); });
  it("remembers what paid work came to", () => { const m = paidOn(say([["o", { k: "paid", s: "x", t: 1, amount: 5, items: ["a", "b"], was: [480, 6000], round: 15 }], ["o", { k: "paid", s: "y", t: 2, amount: 5, items: ["a"], was: [600] }]])); expect([m.get("a")!.was, m.get("b")!.was, m.get("b")!.round]).toEqual([600, 6000, 15]); });
});
