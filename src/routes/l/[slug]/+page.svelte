<script lang="ts">
  import { enhance } from '$app/forms';
  import { fanWorkNotice } from '$lib/fanWork';
  import { sse4OpenUrl } from '$lib/addresses';
  import FrontCover from '$lib/components/FrontCover.svelte';
  import PackIcon from '$lib/components/PackIcon.svelte';
  import Requires from '$lib/components/Requires.svelte';
  let { data, form } = $props();
  const v = $derived(data.view);
  const l = $derived(v.listing);
  let asking = $state(false);
  const ships = $derived(v.contents.filter((c) => c.key === 'designs'));
  const others = $derived(v.contents.filter((c) => c.key !== 'designs'));
  const picFor = (id: string) => data.pictures.find((p) => p.thing_id === id && (p.state === 'shown' || data.mine));
  // THE SLIDESHOW (D-111, D-126): the front first, then the opener and the listing's other pictures; ship shots sit
  // with their ships. A pack's store card is for shared links alone: a pack with no picture shows its drawn front.
  type Slide = { id: string; url: string; sha256?: string; caption: string | null; state: string; source?: string; look?: string | null; screen?: string | null; postcard?: boolean };
  const slides = $derived.by((): Slide[] => {
    const pics: Slide[] = data.pictures.filter((p) => !p.thing_id && (p.state === 'shown' || data.mine) && !(p.source === 'card' && l.kind === 'pack'));
    const all: Slide[] = data.opener ? [{ id: 'opener', url: data.opener, caption: null, state: 'shown' }, ...pics] : pics;
    return data.frontSha ? [...all.filter((p) => p.sha256 === data.frontSha), ...all.filter((p) => p.sha256 !== data.frontSha)] : all;
  });
  const postcards = $derived(slides.filter((p) => p.postcard));
  let slide = $state(0);
  let paused = $state(false);
  $effect(() => {
    if (slides.length < 2 || paused) return;
    const t = setInterval(() => (slide = (slide + 1) % slides.length), 6000);
    return () => clearInterval(t);
  });
  const go = (d: number) => { paused = true; slide = (slide + d + slides.length) % slides.length; };
  // The maker's pictures panel.
  let picMsg = $state<string | null>(null);
  let busy = $state(false);
  async function sendPictures(body: Record<string, unknown>) {
    busy = true; picMsg = null;
    const res = await fetch(`/api/v4/listing/${l.slug}/pictures`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; pictures?: { state: string }[] } | null;
    busy = false;
    if (!res.ok || !out?.ok) { picMsg = out?.message ?? 'That did not work.'; return; }
    const waiting = (out.pictures ?? []).filter((p) => p.state === 'waiting').length;
    picMsg = waiting ? `Saved. ${waiting === 1 ? 'One picture shows' : `${waiting} pictures show`} once a moderator has looked. Reload to see the changes.` : 'Saved. Reload to see the changes.';
  }
  async function addFiles(e: Event) {
    const files = [...((e.target as HTMLInputElement).files ?? [])];
    const add = await Promise.all(files.map((f) => new Promise<{ base64: string; mime: string }>((ok, bad) => {
      const rd = new FileReader();
      rd.onload = () => ok({ base64: String(rd.result).replace(/^data:[^,]*,/, ''), mime: f.type });
      rd.onerror = bad;
      rd.readAsDataURL(f);
    })));
    if (add.length) await sendPictures({ add });
  }
  const fig = (f: Record<string, number> | null) => (f ? Object.entries(f).map(([k, n]) => `${k.replace(/_/g, ' ')} ${n}`).join(' · ') : '');
  import { screenStyle, SCREENS, SCREEN_WORDS, LOOK_WORDS } from '$lib/v4/screens';
  // Which look a picture is (D-113): the store's card is a Diagram; SSE4's camera sends real or vector.
  const lookOf = (p: { source?: string; look?: string | null }) =>
    p.source === 'card' ? LOOK_WORDS.diagram : p.look === 'real' || p.look === 'vector' ? LOOK_WORDS[p.look] : null;
</script>

<svelte:head><title>{l.title} - {data.site.name}</title>{#if data.cover}<meta property="og:image" content={data.cover} />{/if}<meta property="og:title" content={l.title} /></svelte:head>

<p class="crumb"><a href="/shelves">Shelves</a> › {l.kind === 'pack' ? 'Pack' : 'Campaign'}</p>
<h1>{l.title}</h1>
{#if data.summary}<p class="lede">{data.summary}</p>{/if}
{#if data.front.types.length}<p class="types">{#each data.front.types as t (t.id)}<span title={t.line}><PackIcon id={t.id} size={18} />{t.words}</span>{/each}</p>{/if}
{#if !slides.length && l.kind === 'pack'}
  <div class="show"><FrontCover title={l.title} image={null} types={data.front.types} bare /></div>
{:else if slides.length}
  <div class="show" role="region" aria-label="Pictures">
    {#each slides as p, i (p.id)}
      <figure class="slide" class:on={i === slide % slides.length}>
        <img src={p.url} alt={p.caption ?? ''} loading={i === 0 ? 'eager' : 'lazy'} style={screenStyle(p.source === 'card' ? null : p.screen)} />
        {#if p.caption || p.state === 'waiting' || lookOf(p)}<figcaption>{#if lookOf(p)}<span class="look">{lookOf(p)}</span> {/if}{p.caption ?? ''}{#if p.state === 'waiting'} <em>(waiting for a moderator; only you see it)</em>{/if}</figcaption>{/if}
      </figure>
    {/each}
    {#if slides.length > 1}
      <button class="nav prev" aria-label="Previous picture" onclick={() => go(-1)}>‹</button>
      <button class="nav next" aria-label="Next picture" onclick={() => go(1)}>›</button>
      <p class="dots">{#each slides as p, i (p.id)}<button aria-label="Picture {i + 1}" class:on={i === slide % slides.length} onclick={() => { paused = true; slide = i; }}></button>{/each}</p>
    {/if}
  </div>
{/if}

{#if postcards.length}
  <h2 class="cards-title">Postcards</h2>
  <p class="dim small">Pictures from inside the pack. Add it to a campaign in SSE4 to open them there.</p>
  <div class="cards">
    {#each postcards as p (p.id)}<button onclick={() => { paused = true; slide = slides.findIndex((s) => s.id === p.id); }} title={p.caption ?? ''}><img src={p.url} alt={(p.caption ?? 'Postcard').split('. ')[0]} loading="lazy" /></button>{/each}
  </div>
{/if}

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

{#if l.kind === 'pack'}<Requires needs={v.newest?.requires ?? []} requires={data.requires} />{/if}

<dl class="panel facts">
  <dt>Made by</dt><dd>{v.maker?.display_name ?? v.maker?.handle ?? 'unknown'}</dd>
  <dt>Licence</dt><dd>{#each v.licence.pieces as p, i (i)}{#if p.url}<a href={p.url} rel="noopener">{p.text}</a>{:else}{p.text}{/if}{/each}: others may {v.licence.may}.</dd>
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

<h2>{l.kind === 'pack' ? 'Versions' : 'Revisions'}</h2>
<ul class="versions">
  {#each v.items as i (i.id)}
    <li><a href="/v/{i.slug}">{l.kind === 'pack' ? i.pack_version : `Revision ${i.revision ?? 1}`}</a> <span class="dim">{i.created_at.slice(0, 10)}{i.state !== 'public' ? ` · ${i.state}` : ''}{i.pushed_by && data.pushedBy[i.pushed_by] ? ` · pushed by ${data.pushedBy[i.pushed_by]}` : ''}</span>{#if i.what_changed}<br />{i.what_changed}{/if}</li>
  {/each}
</ul>
<p class="dim small">A published version never changes, and stays available to campaigns that use it.</p>

{#if data.mine && l.state !== 'removed' && !v.provisional}
  <div class="panel own">
    <h3>Your listing</h3>
    {#if form?.done}<p class="dim">{form.done}</p>{/if}
    {#if form?.message}<p class="bad">{form.message}</p>{/if}
    <div class="actions">
      <a class="button primary" href="/upload">{l.kind === 'pack' ? 'Upload a new version' : 'Upload a new revision'}</a>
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
    <h4>Pictures</h4>
    <p class="dim small">Up to 13 of your own, beside the pack's postcards, which come with it. Any one can be the front. With none picked, the opener is. A screen (green, amber, mono) puts any picture "in universe" without changing it. Changing pictures never changes a published version.</p>
    <div class="thumbs">
      {#if data.opener}
        <div class="thumb">
          <FrontCover title={l.title} image={data.opener} types={data.front.types} bare />
          <span class="dim small">Opener{!data.frontSha ? ' · front' : ''}</span>
          {#if data.frontSha}<span class="acts"><button disabled={busy} onclick={() => sendPictures({ cover: 'card' })}>Make front</button></span>{/if}
        </div>
      {/if}
      {#each data.pictures.filter((p) => !(p.source === 'card' && l.kind === 'pack')) as p (p.id)}
        <div class="thumb">
          <img src={p.url} alt="" style={screenStyle(p.source === 'card' ? null : p.screen)} />
          <span class="dim small">{p.source === 'card' ? 'Explorers card' : p.postcard ? 'Postcard' : p.source === 'app' ? 'Drawn by SSE4' : 'Yours'}{p.thing_id ? ` · ${p.thing_id}` : ''}{p.state === 'waiting' ? ' · waiting' : ''}{p.sha256 === data.frontSha ? ' · front' : ''}</span>
          <span class="acts">
            {#if !p.thing_id && p.sha256 !== data.frontSha}<button disabled={busy} onclick={() => sendPictures({ cover: p.source === 'card' ? 'card' : p.sha256 })}>Make front</button>{/if}
            {#if p.source !== 'card' && !p.postcard}<button disabled={busy} onclick={() => sendPictures({ remove: [p.sha256] })}>Remove</button>{/if}
            <select aria-label="Screen" disabled={busy} value={p.screen ?? 'night'}
              onchange={(e) => sendPictures({ screens: { [p.source === 'card' ? 'card' : p.sha256]: (e.currentTarget as HTMLSelectElement).value } })}>
              {#each SCREENS as s (s)}<option value={s}>{SCREEN_WORDS[s]}</option>{/each}
            </select>
          </span>
        </div>
      {/each}
    </div>
    <label>Add pictures (JPEG, PNG or WebP, up to 512 KB and 1200 wide each)
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onchange={addFiles} /></label>
    {#if picMsg}<p class="dim">{picMsg}</p>{/if}
    <p class="dim small">Title, summary and fan setting are edited on each version's page for now; a new file is a new version: use Upload a new version, with the same pack id and a higher version number.</p>
  </div>
{/if}

<style>
  h1 { margin: 0 0 6px; }
  .crumb { margin: 0 0 4px; color: var(--ink-faint); font-size: 0.9rem; }
  .lede { color: var(--ink-dim); margin: 0 0 16px; max-width: 64ch; }
  .show { position: relative; margin: 0 0 14px; aspect-ratio: 1200 / 630; max-width: 900px; background: #000; border-radius: 6px; overflow: hidden; }
  .slide { position: absolute; inset: 0; margin: 0; opacity: 0; transition: opacity 0.6s; }
  .slide.on { opacity: 1; }
  .slide img { width: 100%; height: 100%; object-fit: contain; }
  .slide figcaption { padding-right: 20px; max-height: 5.2em; overflow: hidden; position: absolute; left: 0; right: 0; bottom: 0; padding: 6px 10px; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 0.9rem; }
  .nav { position: absolute; top: 50%; transform: translateY(-50%); background: rgba(0, 0, 0, 0.45); color: #fff; border: none; font-size: 2rem; padding: 0 12px; cursor: pointer; }
  .prev { left: 6px; } .next { right: 6px; }
  .dots { position: absolute; bottom: 8px; right: 10px; margin: 0; display: flex; gap: 6px; }
  .dots button { width: 9px; height: 9px; border-radius: 50%; border: none; padding: 0; background: rgba(255, 255, 255, 0.45); cursor: pointer; }
  .look { font-size: 0.75em; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.8; }
  .dots button.on { background: #fff; }
  .types { display: flex; flex-wrap: wrap; gap: 14px; margin: 0 0 12px; color: var(--ink-dim); font-size: 0.95rem; }
  .types span { display: inline-flex; align-items: center; gap: 6px; }
  .cards-title { margin: 18px 0 2px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; margin: 8px 0 14px; max-width: 900px; }
  .cards button { padding: 0; border: 0; background: #000; border-radius: 4px; overflow: hidden; cursor: pointer; }
  .cards img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
  .thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; margin: 8px 0; }
  .thumb { display: flex; flex-direction: column; gap: 4px; }
  .thumb img { width: 100%; border-radius: 4px; }
  .thumb .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .own h4 { margin: 14px 0 4px; }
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
