<script lang="ts">
  // "Requires" on a pack's pages (D-121): each pack it needs, where to get it, what it is and its licence.
  import type { Requires } from '$lib/v4/requires';
  import type { Need } from '$lib/v4/resolve';
  let { needs, requires }: { needs: Need[]; requires: Requires | null } = $props();
  const fetched = $derived((requires?.packs ?? []).some((p) => p.where === 'explorers'));
</script>

{#if needs.length}
  <section class="panel requires" aria-labelledby="requires-title">
    <h2 id="requires-title">Requires</h2>
    {#if requires}
      {#if fetched}<p class="dim">SSE4 offers to fetch the packs that are on Explorers when you add this one.</p>{/if}
      <ul>
        {#each requires.packs as p (p.id)}
          <li>
            <p class="name">
              {#if p.url}<a href={p.url}>{p.title}</a>{:else}<strong>{p.title}</strong>{/if}{#if p.maker}{' '}<span class="dim">by {p.maker}</span>{/if}{#if p.via}{' '}<span class="dim">(needed by {p.via})</span>{/if}
            </p>
            {#if p.what}<p>{p.what}</p>{/if}
            <p class:bad={p.where === 'missing'}>
              {#if p.where === 'explorers'}Available on Explorers: <a href={p.versionUrl}>version {p.version}</a>
              {:else if p.where === 'sse4'}Comes with SSE4. Nothing to download.
              {:else if p.where === 'sse4-add'}Comes with SSE4. Add it from the Packs screen.
              {:else}Not available here: {p.why}.{/if}
            </p>
            {#if p.licence}<p>Licence: {#each p.licence as l, i (i)}{#if l.url}<a href={l.url} rel="noopener">{l.text}</a>{:else}{l.text}{/if}{/each}</p>{/if}
            <p class="dim mono">{p.id} {p.range}</p>
          </li>
        {/each}
      </ul>
      {#if requires.cut}<p class="dim">This list is cut short: those packs need more packs still.</p>{/if}
    {:else}
      <p class="mono">{needs.map((n) => `${n.id} ${n.range}`).join(', ')}</p>
      <p class="dim">Their details could not be read just now. Reload to try again.</p>
    {/if}
  </section>
{/if}

<style>
  .requires { margin: 14px 0; }
  h2 { margin: 0 0 6px; font-size: 1.1rem; }
  p { margin: 0 0 2px; max-width: 70ch; overflow-wrap: anywhere; }
  ul { list-style: none; margin: 8px 0 0; padding: 0; }
  li { padding: 10px 0; border-top: 1px solid var(--edge); }
  li:last-child { padding-bottom: 0; }
  .name { font-size: 1.05rem; }
  .dim { color: var(--ink-faint); font-size: 0.92rem; }
  .mono { font-family: var(--font-mono); font-size: 0.85rem; }
  .bad { color: var(--bad); }
</style>
