<script lang="ts">
  import { onMount } from "svelte";
  import { clock, dayName, dayOf, hm, minutes, shiftDay, short, spanFrom, spell, tally, tooLong, weekOf, wrong, at as atTime, type Card, type Fee, type PayStub, type Shift } from "../shared/shifts.ts";
  import { canInstall, install, installed, ios, onInstallable } from "./device.ts";
  import { me } from "./me.svelte.ts";
  import Door from "./Door.svelte";
  import Panel from "./Panel.svelte";

  onMount(() => {
    void me.open();
    const wake = () => { if (!document.hidden) { me.tick(); void me.sync(); } }, t = setInterval(() => { if (!document.hidden) me.tick(); }, 1000), s = setInterval(() => { if (!document.hidden) void me.sync(); }, 10_000);
    document.addEventListener("visibilitychange", wake); addEventListener("online", wake); const off = onInstallable(() => (addable = true));
    return () => { clearInterval(t); clearInterval(s); document.removeEventListener("visibilitychange", wake); removeEventListener("online", wake); off(); };
  });
  let addable = $state(canInstall()), hideAdd = $state(false), said = $state(""), hold = 0;
  const card = $derived(me.card), today = $derived(dayOf(me.now)), on = $derived(me.on), stuck = $derived(!!on && me.now - on.in > 14 * 3600_000);
  const week = $derived(weekOf(today, card?.weekStarts ?? 0)), may = $derived((card?.edits ?? "show") !== "off"), asks = $derived((card?.edits ?? "show") !== "show" || undefined);
  const sum = (a: string, b: string) => { const t = tally(me.shifts, a, b, card?.weekStarts ?? 0, me.now, !stuck, card?.round ?? 1); return t.regular + t.overtime; };
  const totals = $derived([["Today", sum(today, today)], ["This week", sum(week, shiftDay(week, 6))], ...(card?.hours !== false && card?.period ? [["Pay period", sum(card.period.start, card.period.end)]] : [])] as [string, number][]);
  $effect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute("content", me.s ? (on ? "#0f3b31" : "#edf6f0") : "#ffffff"); });

  type Job = Card["jobs"][number];
  const jobs = $derived(card?.jobs ?? []), jobOf = (id?: string) => jobs.find((j) => j.id === id);
  let fee = $state<{ id: string; job: string; name: string; money: string; note: string; day: string; fixed: boolean; error: string } | null>(null);
  function pick(j: Job | null) {
    if (!j || j.kind === "flat") { fee = { id: "", job: j?.id ?? "", name: j?.name ?? "", money: j?.amount ? (j.amount / 100).toFixed(2) : "", note: "", day: today, fixed: !!j && !j.open, error: "" }; return; }
    if (Date.now() - hold < 1200 || stuck || on?.job === j.id) return; hold = Date.now(); navigator.vibrate?.(30);
    const t = me.time(); if (on) void me.act({ k: "out", s: on.id, t }); void me.act({ k: "in", s: crypto.randomUUID(), t, job: j.id }); said = `${on ? "Switched to" : "Clocked in for"} ${j.name} at ${clock(t)}.`; setTimeout(() => (said = ""), 6000);
  }
  const editFee = (f: Fee) => { const v = f.asked ?? f; fee = { id: f.id, job: v.job ?? "", name: v.name, money: (v.amount / 100).toFixed(2), note: v.note, day: dayOf(v.t), fixed: !!v.job && jobOf(v.job)?.open === false, error: "" }; };
  async function saveFee(drop = false) {
    const f = fee!; if (drop) { const old = me.fees.find((x) => x.id === f.id)!; await me.act({ k: "drop", s: f.id, why: "", ask: asks && !old.gone || undefined }); fee = null; return; }
    const amount = Math.round(Number(f.money.replace(/[$,\s]/g, "")) * 100); if (!f.name.trim()) { f.error = "Say what it was."; return; } if (!Number.isFinite(amount) || amount <= 0) { f.error = "Enter an amount."; return; } if (!f.day || f.day > today) { f.error = "Pick today or an earlier day."; return; }
    const j = jobOf(f.job), same = !!j && j.amount === amount, old = me.fees.find((x) => x.id === f.id), t = f.day === today && !old ? me.time() : old && dayOf(old.t) === f.day ? old.t : atTime(f.day, "12:00");
    await me.act({ k: "fee", s: f.id || crypto.randomUUID(), t, name: f.name.trim(), amount, note: f.note.trim(), job: f.job || undefined, ask: !same || (!!old && asks) || undefined, sure: (same && !old) || undefined }); fee = null;
  }

  function press() {
    if (Date.now() - hold < 1200) return; hold = Date.now(); navigator.vibrate?.(30);
    const t = me.time();
    if (on) { said = `Clocked out at ${clock(t)}. ${spell(minutes({ in: on.in, out: t, gone: false }))}.`; void me.act({ k: "out", s: on.id, t }); }
    else { said = `Clocked in at ${clock(t)}.`; void me.act({ k: "in", s: crypto.randomUUID(), t }); }
    setTimeout(() => (said = ""), 6000);
  }

  // The list of days, newest first, a few weeks at a time.
  let weeks = $state(2);
  const byDay = $derived(Map.groupBy(me.shifts.filter((s) => !s.gone || (s.asked && !s.asked.gone)), (s) => dayOf((s.asked ?? s).in)));
  const feeDay = $derived(Map.groupBy(me.fees.filter((f) => !f.gone || (f.asked && !f.asked.gone)), (f) => dayOf((f.asked ?? f).t)));
  const list = $derived.by(() => { const w = new Map<string, string[]>(); for (const d of [...new Set([...byDay.keys(), ...feeDay.keys()])].sort().reverse()) { const k = weekOf(d, card?.weekStarts ?? 0); w.set(k, [...(w.get(k) ?? []), d]); } return [...w]; });
  const weekName = (w: string) => (w === week ? "This week" : w === shiftDay(week, -7) ? "Last week" : `${dayName(w).split(", ")[1]} to ${dayName(shiftDay(w, 6)).split(", ")[1]}`);
  const remark = (s: Shift) => (s.asked ? "Waiting for the office" : s.log.at(-1)?.what === "back" ? "The office kept the original" : s.log.findLast((l) => l.what !== "ok" && l.what !== "late" && l.what !== "ahead")?.by === "o" ? "Changed by the office" : !s.real.in && s.log.length ? (s.log[0].by === "w" ? "Added by you" : "Added by the office") : s.log.some((l) => l.by === "w" && l.what !== "late" && l.what !== "ahead") ? "Changed by you" : "");

  let fix = $state<{ s: Shift | null; day: string; a: string; b: string; why: string; error: string; long?: string } | null>(null), stub = $state<PayStub | null>(null), account = $state(false);
  const edit = (s: Shift | null, day = today) => { const x = s?.asked ?? s; fix = { s, day: x ? dayOf(x.in) : day, a: x ? hm(x.in) : "", b: x?.out ? hm(x.out) : "", why: "", error: "" }; };
  const WHYS = ["Forgot to clock in", "Forgot to clock out", "Wrong time"];
  async function saveFix(drop = false) {
    const f = fix!; if (!f.why.trim()) { f.error = "Say why, so the office knows."; return; }
    const ask = asks;
    if (drop) { await me.act({ k: "drop", s: f.s!.id, why: f.why.trim(), ask }); fix = null; return; }
    if (!f.day || !f.a) { f.error = "Fill in when you started."; return; } if (!f.b && f.s?.id !== on?.id) { f.error = "Fill in when you finished."; return; }
    const [a, b] = spanFrom(f.day, f.a, f.b);
    // Untouched times keep their exact seconds, and their place on a night when an hour happens twice.
    const x = f.s?.asked ?? f.s, i = x && hm(x.in) === f.a && dayOf(x.in) === f.day ? x.in : a, o = x?.out && hm(x.out) === f.b && dayOf(x.in) === f.day ? x.out : b;
    const bad = wrong(me.shifts, f.s?.id ?? "", i, o, me.time()), long = `${f.day} ${f.a} ${f.b}`; if (bad) { f.error = bad; return; }
    if (tooLong(i, o) && f.long !== long) { f.long = long; f.error = tooLong(i, o); return; }
    if (x && i === x.in && o === x.out) { f.error = "Nothing changed yet."; return; }
    await me.act({ k: "fix", s: f.s?.id ?? crypto.randomUUID(), in: i, out: o, why: f.why.trim(), ask, job: x?.job }); fix = null;
  }
  let left = $state(""), leftBad = $state(""), leftLong = "";
  async function finishStuck() { const [, b] = spanFrom(dayOf(on!.in), hm(on!.in), left), bad = !left || !b ? "Enter the time you left." : wrong(me.shifts, on!.id, on!.in, b, me.time()); if (bad) { leftBad = bad; return; } if (tooLong(on!.in, b) && leftLong !== left) { leftLong = left; leftBad = tooLong(on!.in, b); return; } await me.act({ k: "fix", s: on!.id, in: on!.in, out: b, why: "Forgot to clock out", job: on!.job, ask: asks }); left = leftBad = ""; }
  let old = $state(""), next = $state(""), pwSaid = $state(""), pwBusy = $state(false);
  async function changePw() { if (next.length < 8) { pwSaid = "Use at least 8 characters."; return; } pwBusy = true; try { await me.password(old, next); pwSaid = "Password changed."; old = next = ""; } catch (e) { pwSaid = (e as Error).message; } pwBusy = false; }
  const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const cash = (c: number) => (c % 100 ? money(c) : money(c).slice(0, -3));
  const mid = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
</script>

{#if me.ready && !me.s}<Door />
{:else if me.s}
  <main>
    <section class="hero" class:on={!!on}>
      <header><span class="grow cut">{card?.office || me.s.office}</span><button aria-label="Your account" onclick={() => { account = true; pwSaid = ""; }}>{(card?.first || me.s.first).slice(0, 1).toUpperCase()}</button></header>
      {#if stuck && on}
        <h1>When did you finish on {dayName(dayOf(on.in), true).split(",")[0]}?</h1>
        <p>You clocked in at {clock(on.in)} and never clocked out.</p>
        <form onsubmit={(e) => { e.preventDefault(); void finishStuck(); }}><input type="time" aria-label="Time you finished" bind:value={left} />{#if leftBad}<p role="alert">{leftBad}</p>{/if}<button class="punch">Save that time</button></form>
      {:else}
        <div class="now" aria-live="polite">{#if on}<strong>{short(minutes(on, me.now))}</strong><span>{jobOf(on.job) ? `${jobOf(on.job)!.name} since` : "On the clock since"} {clock(on.in)}</span>{:else}<strong>{clock(me.now)}</strong><span>{dayName(today, true)}</span>{/if}</div>
        <button class="punch" onclick={press}>{on ? "Clock out" : "Clock in"}</button>
        <p class="said" role="status">{me.mine.length && !me.online ? "Saved on this phone. It sends itself when you have a signal." : said}</p>
      {/if}
      <dl>{#each totals as [n, m] (n)}<div><dt>{n}</dt><dd>{short(m)}</dd></div>{/each}</dl>
    </section>

    {#if jobs.length || card?.other}
      <section><h2>{on ? "Switch or add" : "Jobs"}</h2><div class="jobs">
        {#each jobs as j (j.id)}<button class:cur={on?.job === j.id} onclick={() => pick(j)}><i style:background={j.color}></i><span class="grow"><strong>{j.name}</strong><small>{on?.job === j.id ? "On it now" : j.amount === null ? "By the hour" : j.kind === "hourly" ? `${cash(j.amount)} an hour` : j.open ? `Usually ${cash(j.amount)}` : cash(j.amount)}</small></span></button>{/each}
        {#if card?.other}<button onclick={() => pick(null)}><i class="plus">+</i><span class="grow"><strong>Something else</strong><small>Any amount</small></span></button>{/if}
      </div></section>
    {/if}

    {#if !installed && !hideAdd && (addable || ios)}
      <section class="add"><div class="grow"><strong>Keep Punch In on your Home Screen</strong>{#if !addable}<div class="small">Tap Share, then Add to Home Screen, and sign in there.</div>{/if}</div>{#if addable}<button class="btn" onclick={async () => { if (await install()) hideAdd = true; addable = canInstall(); }}>Add</button>{/if}<button class="link" onclick={() => (hideAdd = true)}>Later</button></section>
    {/if}

    {#if card?.notes.length}<section><h2>From the office</h2>{#each card.notes as n (n.id)}<article><strong>{n.title}</strong>{#if n.text}<p>{n.text}</p>{/if}</article>{/each}</section>{/if}

    <section>
      <div class="bar"><h2 class="grow">Your hours</h2>{#if may}<button class="link" onclick={() => edit(null)}>Add missed time</button>{/if}</div>
      {#each list.slice(0, weeks) as [w, days] (w)}
        <h3><span class="grow">{weekName(w)}</span><span>{short(sum(w, shiftDay(w, 6)))}</span></h3>
        {#each days as d (d)}{#each byDay.get(d) ?? [] as s, i (s.id)}{@const st = remark(s)}{@const v = s.asked ?? s}
          <button class="row" disabled={!may || (stuck && s.id === on?.id)} onclick={() => edit(s)}><span class="d">{i ? "" : `${dayName(d).split(",")[0]} ${Number(d.slice(8))}`}</span><span class="grow">{clock(v.in)} to {v.out ? clock(v.out) : "now"}{#if jobOf(v.job) || st}<small class:wait={!!s.asked}>{[jobOf(v.job)?.name, st].filter(Boolean).join(", ")}</small>{/if}</span><span>{short(minutes(v, me.now, card?.round ?? 1))}</span></button>
        {/each}{#each feeDay.get(d) ?? [] as f, i (f.id)}{@const v = f.asked ?? f}
          <button class="row" disabled={!may} onclick={() => editFee(f)}><span class="d">{i || byDay.has(d) ? "" : `${dayName(d).split(",")[0]} ${Number(d.slice(8))}`}</span><span class="grow">{v.name}{#if v.note || f.asked || f.first === "o"}<small class:wait={!!f.asked}>{f.asked ? "Waiting for the office" : v.note || "Added by the office"}</small>{/if}</span><span>{cash(v.amount)}</span></button>
        {/each}{/each}
      {:else}<p class="soft">Your days show up here after you clock in.</p>{/each}
      {#if list.length > weeks}<button class="link" onclick={() => (weeks += 4)}>Show earlier weeks</button>{/if}
    </section>

    {#if card && (card.owed || card.period?.payDate || card.rate || card.details.length || card.stubs.length)}
      <section><h2>Pay and details</h2>
        {#if card.owed}<div class="row"><span class="grow">Not paid yet</span><strong>{cash(card.owed)}</strong></div>{/if}
        {#if card.period?.payDate}<div class="row"><span class="grow">Next payday</span><span>{dayName(card.period.payDate)}</span></div>{/if}
        {#if card.rate}<div class="row"><span class="grow">Pay rate</span><span>{card.rate}</span></div>{/if}
        {#each card.details as x (x.label)}<div class="row"><span class="grow">{x.label}</span><span class="val">{x.value}</span></div>{/each}
        {#each card.stubs as x (x.id)}<button class="row" onclick={() => (stub = x)}><span class="grow">Paid {mid(x.payDate)}<small>{mid(x.start)} to {mid(x.end)}</small></span><span>{money(x.net)}</span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>{/each}
      </section>
    {/if}
  </main>
{/if}

{#if fix}
  <Panel title={fix.s ? "Change this time" : "Add missed time"} onclose={() => (fix = null)}>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); void saveFix(); }}>
      <label class="field">Day<input type="date" bind:value={fix.day} max={today} /></label>
      <div class="two"><label class="field">Started<input type="time" bind:value={fix.a} /></label><label class="field">Finished<input type="time" bind:value={fix.b} /></label></div>
      <div class="field">Why?<div class="chips">{#each WHYS as w (w)}<button type="button" aria-pressed={fix.why === w} onclick={() => (fix!.why = w)}>{w}</button>{/each}</div><input aria-label="Why" bind:value={fix.why} maxlength="200" placeholder="Or say it your way" /></div>
      {#if fix.error}<p class="bad" role="alert">{fix.error}</p>{/if}
      <button class="btn main">{card?.edits === "ask" ? "Send to the office" : "Save"}</button>
      <p class="soft small">{card?.edits === "ask" ? "It counts once the office says yes." : "The office sees the change next to the original time."}</p>
      {#if fix.s && fix.s.out}<button type="button" class="link drop" onclick={() => saveFix(true)}>Remove this entry</button>{/if}
    </form>
  </Panel>
{/if}
{#if fee}
  <Panel title={fee.id ? "Change this" : fee.job ? fee.name : "Something else"} onclose={() => (fee = null)}>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); void saveFee(); }}>
      {#if !fee.job}<label class="field">What was it?<input bind:value={fee.name} maxlength="80" /></label>{/if}
      {#if fee.fixed}<div class="fixed">${fee.money.replace(/\.00$/, "")}</div>{:else}<label class="field">Amount<input bind:value={fee.money} inputmode="decimal" placeholder="0.00" /></label>{/if}
      <label class="field">Day<input type="date" bind:value={fee.day} max={today} /></label>
      <label class="field">Note<input bind:value={fee.note} maxlength="300" placeholder="Optional" /></label>
      {#if fee.error}<p class="bad" role="alert">{fee.error}</p>{/if}
      <button class="btn main">{fee.id ? "Save" : "Log it"}</button>
      {#if !fee.fixed}<p class="soft small">The office approves {fee.job ? "a different amount" : "it"} before it counts.</p>{/if}
      {#if fee.id}<button type="button" class="link drop" onclick={() => saveFee(true)}>Remove this</button>{/if}
    </form>
  </Panel>
{/if}
{#if stub}
  <Panel title={`Paid ${dayName(stub.payDate, true)}`} onclose={() => (stub = null)}>
    <div><div class="row"><span class="grow">For</span><span>{mid(stub.start)} to {mid(stub.end)}</span></div>
      {#if stub.hours}<div class="row"><span class="grow">Hours</span><span>{stub.hours}{stub.ot ? ` + ${stub.ot} overtime` : ""}</span></div>{/if}
      <div class="row"><strong class="grow">Gross pay</strong><strong>{money(stub.gross)}</strong></div>
      {#each stub.out as x (x.label)}<div class="row"><span class="grow">{x.label}</span><span>-{money(x.amount)}</span></div>{/each}
      <div class="row big"><strong class="grow">Take-home</strong><strong>{money(stub.net)}</strong></div>
      <p class="soft small" style="margin-top:.8rem">This year so far: {money(stub.yearGross)} gross, {money(stub.yearNet)} take-home.</p></div>
  </Panel>
{/if}
{#if account && me.s}
  <Panel title={card?.first || me.s.first} onclose={() => (account = false)}>
    <p class="soft">Signed in as {me.s.user}</p>
    <details><summary>Change password</summary><form class="stack" onsubmit={(e) => { e.preventDefault(); void changePw(); }}><input type="text" autocomplete="username" value={me.s.user} hidden readonly /><label class="field">Current password<input type="password" autocomplete="current-password" bind:value={old} /></label><label class="field">New password<input type="password" autocomplete="new-password" bind:value={next} /></label><button class="btn main" disabled={pwBusy}>{pwBusy ? "Changing..." : "Change password"}</button></form></details>
    {#if pwSaid}<p role="status">{pwSaid}</p>{/if}
    <button class="btn" onclick={async () => { try { await me.signout(); account = false; } catch (e) { pwSaid = (e as Error).message; } }}>Sign out</button>
    <p class="soft small">Your hours stay safe with the office. Sign in on any phone to see them again.</p>
  </Panel>
{/if}

<style>
  main { max-width: 460px; margin: 0 auto; padding-bottom: calc(env(safe-area-inset-bottom) + 2.5rem); }
  /* The whole top of the phone says which way it is: pale when off, deep green on the clock. */
  .hero { background: var(--band); padding: calc(env(safe-area-inset-top) + .8rem) 1.35rem 1.35rem; border-radius: 0 0 26px 26px; transition: background-color .35s, color .35s; }
  .hero.on { background: var(--deep); color: #fff; }
  .hero header { display: flex; align-items: center; gap: 1rem; font-weight: 600; } .cut { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hero header button { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--spruce); color: #fff; font-weight: 700; } .hero.on header button { background: #ffffff26; }
  .now { display: grid; justify-items: center; padding: 2.1rem 0 1.6rem; } .now strong { font-size: clamp(3.4rem, 19vw, 5rem); line-height: 1; letter-spacing: -.045em; font-weight: 700; } .hero:not(.on) .now strong { font-size: clamp(2.8rem, 15vw, 4rem); } .now span { margin-top: .6rem; }
  .hero h1 { margin: 1.4rem 0 .5rem; } .hero form { display: grid; gap: .7rem; margin: 1rem 0 1.5rem; } .hero form input { color: var(--ink); }
  .punch { width: 100%; min-height: 92px; border: 0; border-radius: 22px; font-size: 1.6rem; font-weight: 700; letter-spacing: -.01em; background: var(--spruce); color: #fff; } .hero.on .punch { background: var(--mark); color: var(--ink); } .punch:active { transform: scale(.98); }
  .said { min-height: 2.9rem; padding-top: .6rem; text-align: center; }
  dl { display: flex; margin: 0; border-top: 1.5px solid #14302b1f; padding-top: .9rem; } .on dl { border-color: #ffffff2e; } dl div { flex: 1; text-align: center; } dt { font-size: .92rem; opacity: .82; } dd { margin: 0; font-size: 1.35rem; font-weight: 700; letter-spacing: -.02em; }
  section:not(.hero) { padding: 1.7rem 1.35rem 0; }
  section.add { display: flex; align-items: center; gap: .8rem; margin: 1.1rem 1.35rem 0; padding: .7rem 1rem; background: var(--mark-soft); border-radius: 14px; } .add .btn { min-height: 44px; }
  article { padding: .7rem 0; border-bottom: 1px solid var(--rule); } article p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .jobs { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; margin-top: .7rem; } .jobs button { display: flex; align-items: center; gap: .65rem; min-height: 64px; padding: .5rem .8rem; border: 1.5px solid var(--line); border-radius: 14px; background: #fff; text-align: left; line-height: 1.25; } .jobs button:active { transform: scale(.98); } .jobs .cur { border-color: var(--spruce); background: var(--band); } .jobs i { width: 14px; height: 14px; border-radius: 5px; flex: none; } .jobs .plus { display: grid; place-items: center; font-style: normal; font-size: 1.4rem; color: var(--spruce); } .jobs strong { font-weight: 650; overflow-wrap: anywhere; } .jobs small { display: block; color: var(--soft); font-size: .9rem; }
  .fixed { font-size: 2.6rem; font-weight: 700; letter-spacing: -.03em; line-height: 1; }
  .bar { display: flex; align-items: center; }
  h3 { display: flex; font-size: .95rem; color: var(--soft); font-weight: 650; padding: .8rem 0 .35rem; border-bottom: 1.5px solid var(--line); }
  .row { display: flex; align-items: center; gap: .7rem; width: 100%; min-height: 54px; padding: .5rem 0; border: 0; border-bottom: 1px solid var(--rule); background: none; text-align: left; color: inherit; } .row:disabled { cursor: default; } button.row:not(:disabled):active { background: var(--band); }
  .row .d { width: 4rem; font-weight: 650; white-space: nowrap; } .row small { display: block; color: var(--soft); font-size: .9rem; } .row small.wait { color: #8a6200; } .row :global(svg) { color: var(--soft); flex: none; } .val { text-align: right; overflow-wrap: anywhere; max-width: 60%; }
  .row.big { font-size: 1.2rem; border-bottom: 0; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: .8rem; }
  .chips { display: flex; flex-wrap: wrap; gap: .5rem; } .chips button { min-height: 44px; padding: 0 .9rem; border-radius: 22px; border: 1.5px solid var(--line); background: #fff; font-weight: 500; font-size: .98rem; } .chips button[aria-pressed="true"] { background: var(--mark); border-color: var(--mark); font-weight: 650; }
  .drop { color: var(--bad); justify-self: center; }
  summary { font-weight: 650; min-height: 44px; display: flex; align-items: center; cursor: pointer; } details form { padding-top: .4rem; }
</style>
