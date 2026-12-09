<script lang="ts">
  import { enhance } from '$app/forms';
  import { fanWorkNotice } from '$lib/fanWork';
  import { sse4OpenUrl } from '$lib/addresses';
  let { data, form } = $props();
  const v = $derived(data.view);
  const l = $derived(v.listing);
  let asking = $state(false);
  const ships = $derived(v.contents.filter((c) => c.key === 'designs'));
  const others = $derived(v.contents.filter((c) => c.key !== 'designs'));
  const picFor = (id: string) => data.pictures.find((p) => p.thing_id === id);
  const fig = (f: Record<string, number> | null) => (f ? Object.entries(f).map(([k, n]) => `${k.replace(/_/g, ' ')} ${n}`).join(' · ') : '');
</script>

<svelte:head><title>{l.title} - {data.site.name}</title></svelte:head>

<p class="crumb"><a href="/shelves">Shelves</a> › {l.kind === 'pack' ? 'Pack' : 'Campaign'}</p>
<h1>{l.title}</h1>
{#if l.summary}<p class="lede">{l.summary}</p>{/if}
{#if data.cover}<img class="cover" src={data.cover} alt="" />{/if}

{#if l.state === 'withdrawn'}
  <div class="panel notice"><p><strong>Off the shelf:</strong> its maker took it off the shelves. Every version is still served at its address.</p></div>
{:else if l.state !== 'public'}
  <div class="panel notice bad"><p><strong>{l.state === 'held' ? 'Held' : 'Removed'}:</strong> not shown to anyone else.</p></div>
{/if}

{#if l.fan_setting}<div class="panel fan"><strong>Unofficial fan work: {l.fan_setting}.</strong> {fanWorkNotice(l.fan_setting)}</div>{/if}

{#if v.newest && data.newestMetaUrl}
  <div class="actions">
    <a class="download" href={sse4OpenUrl(data.newestMetaUrl)} rel="noopener">{l.kind === 'pack' ? 'Add the newest to my campaign in SSE4' : 'Open the newest in SSE4'}</a>
    <a class="download plain" href="/v/{v.newest.slug}">{l.kind === 'pack' ? `Version ${v.newest.pack_version}` : `Revision ${v.newest.revision ?? 1}`}</a>
  </div>
{/if}

<dl class="panel facts">
  <dt>Made by</dt><dd>{v.maker?.display_name ?? v.maker?.handle ?? 'unknown'}</dd>
  <dt>Licence</dt><dd>{#if v.licence.url}<a href={v.licence.url} rel="noopener">{v.licence.label}</a>{:else}{v.licence.label}{/if}: others may {v.licence.may}.</dd>
  {#if l.kind === 'pack'}<dt>Pack id</dt><dd class="mono">{l.key}</dd>{/if}
  {#if data.newestLine}<dt>Holds</dt><dd>{data.newestLine}</dd>{/if}
  {#if v.builtOn.length}
    <dt>Built on</dt>
    <dd>{#each v.builtOn as b, i (b.pack + b.version)}{#if b.url}<a href={b.url}>{b.title}</a>{:else}<span class="mono">{b.pack} {b.version}</span>{/if}{b.maker ? ` by ${b.maker}` : ''}{i < v.builtOn.length - 1 ? ', ' : ''}{/each}</dd>
  {/if}
  {#if v.builtOnThis.length}
    <dt>Built on this</dt><dd>{#each v.builtOnThis as b, i (b.slug)}<a href="/l/{b.slug}">{b.title}</a>{i < v.builtOnThis.length - 1 ? ', ' : ''}{/each}</dd>
  {/if}
</dl>

{#if ships.length}
  <h2>Ships and structures</h2>
  <div class="grid">
    {#each ships as s (s.thing_id)}
      <div class="panel thing">
        {#if picFor(s.thing_id)}<img src={picFor(s.thing_id)?.url} alt="" />{/if}
        <strong>{s.name ?? s.thing_id}</strong>
        {#if s.figures}<span class="dim small">{fig(s.figures)}</span>{/if}
      </div>
    {/each}
  </div>
{/if}
{#if others.length}
  <h2>What else it holds</h2>
  <ul class="things">{#each others.slice(0, 200) as c (c.key + c.thing_id)}<li><span class="dim">{c.key}</span> {c.name ?? c.thing_id}{#if c.figures} <span class="dim small">{fig(c.figures)}</span>{/if}</li>{/each}</ul>
  {#if others.length > 200}<p class="dim small">and {others.length - 200} more.</p>{/if}
{/if}

{#if data.pictures.filter((p) => !p.thing_id && p.sha256 !== l.cover_sha256).length}
  <h2>Pictures</h2>
  <div class="grid">{#each data.pictures.filter((p) => !p.thing_id && p.sha256 !== l.cover_sha256) as p (p.id)}<figure><img src={p.url} alt={p.caption ?? ''} />{#if p.caption}<figcaption class="dim small">{p.caption}</figcaption>{/if}</figure>{/each}</div>
{/if}

<h2>{l.kind === 'pack' ? 'Versions' : 'Revisions'}</h2>
<ul class="versions">
  {#each v.items as i (i.id)}
    <li><a href="/v/{i.slug}">{l.kind === 'pack' ? i.pack_version : `Revision ${i.revision ?? 1}`}</a> <span class="dim">{i.created_at.slice(0, 10)}{i.state !== 'public' ? ` · ${i.state}` : ''}</span></li>
  {/each}
</ul>
<p class="dim small">A published version never changes, and stays available to campaigns that use it.</p>

{#if data.mine && l.state !== 'removed' && !v.provisional}
  <div class="panel own">
    <h3>Your listing</h3>
    {#if form?.done}<p class="dim">{form.done}</p>{/if}
    {#if form?.message}<p class="bad">{form.message}</p>{/if}
    <div class="actions">
      {#if l.state === 'public'}
        <form method="POST" action="?/shelf" use:enhance><input type="hidden" name="on" value="0" /><button type="submit">Take off the shelf</button></form>
      {:else if l.state === 'withdrawn'}
        <form method="POST" action="?/shelf" use:enhance><input type="hidden" name="on" value="1" /><button type="submit">Put back on the shelf</button></form>
      {/if}
      <button onclick={() => (asking = !asking)}>Ask for removal</button>
    </div>
    {#if asking}
      <form method="POST" action="?/removal" use:enhance>
        <label>Why should it be removed? The owner reads this and decides; nothing changes until then.
          <textarea name="reason" maxlength="1000" rows="3" required></textarea></label>
        <label>Only one version (leave as is for the whole listing)
          <select name="item"><option value="">The whole listing</option>{#each v.items as i (i.id)}<option value={i.slug}>{l.kind === 'pack' ? i.pack_version : `Revision ${i.revision ?? 1}`}</option>{/each}</select></label>
        <button type="submit">Send to the owner</button>
      </form>
    {/if}
    <p class="dim small">Title, summary and fan setting are edited on each version's page for now; a new file is a new version.</p>
  </div>
{/if}

<style>
  h1 { margin: 0 0 6px; }
  .crumb { margin: 0 0 4px; color: var(--ink-faint); font-size: 0.9rem; }
  .lede { color: var(--ink-dim); margin: 0 0 16px; max-width: 64ch; }
  .cover { max-width: 100%; max-height: 420px; border-radius: 6px; display: block; margin: 0 0 14px; }
  .download.plain { background: transparent; color: var(--accent); border: 1px solid var(--accent); }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 14px 0; align-items: center; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; }
  .facts dt { color: var(--ink-faint); }
  .facts dd { margin: 0; overflow-wrap: anywhere; }
  .mono { font-family: var(--font-mono); font-size: 0.9rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  .thing { display: flex; flex-direction: column; gap: 4px; }
  .thing img, figure img { width: 100%; border-radius: 4px; }
  figure { margin: 0; }
  .things { padding-left: 18px; columns: 2; }
  .dim { color: var(--ink-faint); }
  .small { font-size: 0.88rem; }
  .bad { color: var(--bad); }
  .fan { color: var(--ink-dim); font-size: 0.92rem; }
  .own h3 { margin: 0 0 8px; }
  label { display: block; margin: 8px 0; color: var(--ink-dim); }
  label textarea, label select { display: block; width: 100%; margin-top: 4px; }
  @media (max-width: 560px) { .facts { grid-template-columns: 1fr; } .things { columns: 1; } }
</style>
