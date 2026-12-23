<script lang="ts">
  import { showCode, tidyCode } from "../shared/seal.ts";
  import { installed, ios } from "./device.ts";
  import { me } from "./me.svelte.ts";
  import Mark from "./Mark.svelte";
  const fromLink = tidyCode(decodeURIComponent(location.hash.slice(1)));
  let step = $state<"install" | "code" | "choose" | "signin">(fromLink.length === 10 ? (ios && !installed ? "install" : "code") : "signin");
  let code = $state(fromLink.length === 10 ? showCode(fromLink) : ""), user = $state(""), pass = $state(""), show = $state(false), error = $state(""), busy = $state(false);
  let who = $state.raw<Awaited<ReturnType<typeof me.look>> | null>(null);
  async function go(f: () => Promise<void>) { if (busy) return; busy = true; error = ""; try { await f(); } catch (e) { error = (e as Error).message; } busy = false; }
  const check = () => go(async () => { if (tidyCode(code).length !== 10) throw new Error("The code has 10 letters and numbers."); who = await me.look(code); step = "choose"; });
  if (step === "code" && fromLink) void check();
  const join = () => go(async () => { if (user.trim().length < 2) throw new Error("Choose a username."); if (pass.length < 8) throw new Error("Use at least 8 characters for the password."); await me.join(who!, user, pass); history.replaceState(null, "", "/"); });
  const signin = () => go(async () => { if (!user.trim() || !pass) throw new Error("Enter your username and password."); await me.signin(user, pass); history.replaceState(null, "", "/"); });
</script>
<div class="screen">
  <Mark size={56} />
  {#if step === "install"}
    <h1>Put Punch In on your Home Screen</h1>
    <ol><li><span>Tap the <strong>Share</strong> button <svg width="20" height="22" viewBox="0 0 20 22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14V2M6 5.500 10 1.500l4 4M6 9H3v11.500h14V9h-3" /></svg></span></li><li><span>Tap <strong>Add to Home Screen</strong></span></li><li><span>Open <strong>Punch In</strong> from your Home Screen to finish</span></li></ol>
    <p class="soft">If it asks for a code there, it's <strong class="code">{code}</strong></p>
    <button class="link" onclick={() => { step = "code"; void check(); }}>Use it in the browser instead</button>
  {:else if step === "code"}
    <h1>Enter your code</h1><p class="soft">The office gives you one the first time.</p>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); void check(); }}>
      <label class="field">One-time code<input class="code" bind:value={code} autocapitalize="characters" autocomplete="one-time-code" autocorrect="off" spellcheck="false" placeholder="ABCDE-FGHJK" maxlength="13" /></label>
      {#if error}<p class="bad" role="alert">{error}</p>{/if}
      <button class="btn main" disabled={busy}>{busy ? "Checking..." : "Continue"}</button>
    </form>
    <button class="link" onclick={() => { step = "signin"; error = ""; }}>I already have a username</button>
  {:else if step === "choose"}
    <h1>Hi {who!.wrap.first}</h1><p class="soft">Choose how you'll sign in to {who!.wrap.office || "Punch In"} from now on.</p>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); void join(); }}>
      <label class="field">Username<input name="username" bind:value={user} autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" /></label>
      <label class="field">Password<span class="pw"><input name="password" type={show ? "text" : "password"} bind:value={pass} autocomplete="new-password" minlength="8" /><button type="button" onclick={() => (show = !show)}>{show ? "Hide" : "Show"}</button></span><span class="soft small plain">At least 8 characters</span></label>
      {#if error}<p class="bad" role="alert">{error}</p>{/if}
      <button class="btn main" disabled={busy}>{busy ? "Setting up..." : "Start using Punch In"}</button>
    </form>
  {:else}
    <h1>Sign in</h1>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); void signin(); }}>
      <label class="field">Username<input name="username" bind:value={user} autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" /></label>
      <label class="field">Password<span class="pw"><input name="password" type={show ? "text" : "password"} bind:value={pass} autocomplete="current-password" /><button type="button" onclick={() => (show = !show)}>{show ? "Hide" : "Show"}</button></span></label>
      {#if error}<p class="bad" role="alert">{error}</p>{/if}
      <button class="btn main" disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
    </form>
    <button class="link" onclick={() => { step = "code"; error = ""; }}>I have a one-time code</button>
    <p class="soft small">Forgot your password? Ask the office for a new code.</p>
  {/if}
</div>
<style>
  .screen { display: grid; align-content: start; gap: 1.1rem; } h1 { margin-top: .4rem; } form { margin-top: .3rem; }
  ol { margin: 0; padding: 0; list-style: none; counter-reset: n; display: grid; gap: .9rem; font-size: 1.08rem; } li { counter-increment: n; display: flex; gap: .85rem; align-items: center; } li::before { content: counter(n); width: 34px; height: 34px; border-radius: 50%; background: var(--mark); font-weight: 700; display: grid; place-items: center; flex: none; } li svg { color: var(--spruce); vertical-align: -4px; }
  .code { letter-spacing: .08em; font-weight: 700; white-space: nowrap; color: var(--ink); } input.code { font-size: 1.35rem; text-transform: uppercase; }
  .pw { position: relative; display: block; } .pw input { padding-right: 5rem; } .pw button { position: absolute; right: 4px; top: 4px; bottom: 4px; padding: 0 .9rem; border: 0; background: none; color: var(--spruce); font-weight: 650; } .plain { font-weight: 400; }
</style>
