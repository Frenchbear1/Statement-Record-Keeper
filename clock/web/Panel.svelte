<script lang="ts">
  import type { Snippet } from "svelte";
  let { title, onclose, children }: { title: string; onclose: () => void; children: Snippet } = $props();
  let el: HTMLDialogElement;
  $effect(() => { el.showModal(); });
</script>
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={el} oncancel={(e) => { e.preventDefault(); onclose(); }} onclick={(e) => { if (e.target === el) onclose(); }}>
  <div><header><h2 class="grow">{title}</h2><button aria-label="Close" onclick={onclose}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button></header>{@render children()}</div>
</dialog>
<style>
  header { display: flex; align-items: center; } h2 { font-size: 1.3rem; letter-spacing: -.01em; }
  header button { border: 0; background: var(--band); width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; }
</style>
