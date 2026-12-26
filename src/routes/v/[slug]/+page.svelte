<script lang="ts">
  import { whatItHolds } from '$lib/v4/read';
  import { licenceIdOf, licenceWords } from '$lib/v4/licence';
  import { fanWorkNotice } from '$lib/fanWork';
  import { sse4OpenUrl } from '$lib/addresses';
  import { enhance } from '$app/forms';
  import ItemBadges from '$lib/components/ItemBadges.svelte';
  import Requires from '$lib/components/Requires.svelte';
  import { v4Badges } from '$lib/itemBadges';
  let { data, form } = $props();
  // The licence in words with what others may do (D-117): one licence or an AND / OR mix of known ones.
  const licenceText = (terms: string | null, asWritten: string | null) => { const w = licenceWords(terms, asWritten); return `${w.label}: others may ${w.may}`; };
  let editing = $state(false);
  const it = $derived(data.item);
  let copied = $state(false);
  let reportOpen = $state(false);
  let reportReason = $state('content');
  let reportDetail = $state('');
  let reportDone = $state<string | null>(null);
  let note = $state('');
  let staffMsg = $state<string | null>(null);

  async function copyLink() {
    try { await navigator.clipboard.writeText(data.metaUrl); copied = true; setTimeout(() => (copied = false), 2000); } catch { /* the link is shown below anyway */ }
  }
  async function report(e: Event) {
    e.preventDefault();
    const body = new FormData();
    body.set('slug', it.slug); body.set('reason', reportReason); body.set('detail', reportDetail);
    const res = await fetch('/api/v4/report', { method: 'POST', body });
    reportDone = res.ok ? 'Thank you. A moderator will look at it.' : ((await res.json().catch(() => null) as { message?: string } | null)?.message ?? 'That report could not be sent.');
  }
  async function act(action: string) {
    const res = await fetch('/api/admin/v4', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: it.id, action, note }) });
    staffMsg = res.ok ? 'Done. Reload to see it.' : ((await res.text()) || 'That did not work.');
  }
</script>

<svelte:head><title>{it.title} - {data.site.name}</title></svelte:head>

<p class="crumb"><a href="/shelves">Shelves</a> › {data.shelfTitle}{#if data.listingSlug} › <a href="/l/{data.listingSlug}">{it.kind === 'pack' ? 'All versions' : 'All revisions'}</a>{/if}</p>
<h1>{it.title}</h1>
<p class="badgeline"><ItemBadges badges={v4Badges(it)} /></p>
{#if it.summary}<p class="lede">{it.summary}</p>{/if}

{#if it.state === 'withdrawn'}
  <div class="panel notice"><p><strong>Off the shelf:</strong> its maker took it off the shelves. It is not listed or searched, and its address still works for anyone who has it.</p></div>
{:else if it.state === 'draft'}
  <div class="panel notice"><p><strong>Draft:</strong> only its maker sees this. Not published yet.</p></div>
{:else if it.state !== 'public'}
  <div class="panel notice bad"><p><strong>{it.state === 'held' ? 'Held' : 'Removed'}:</strong> not shown or served to anyone else. {it.hold_note ?? ''}</p></div>
{/if}

{#if data.mine && it.state !== 'removed'}
  <div class="panel own">
    <h3>Your listing</h3>
    {#if form?.done}<p class="dim">{form.done}</p>{/if}
    {#if form?.message}<p class="bad">{form.message}</p>{/if}
    {#if editing}
      <form method="POST" action="?/edit" use:enhance={() => async ({ update }) => { await update({ reset: false }); editing = false; }}>
        <label>Title <input name="title" value={it.title} maxlength={data.limits.title} required /></label>
        <label>Summary <textarea name="summary" maxlength={data.limits.summary} rows="3">{it.summary ?? ''}</textarea></label>
        <label>Unofficial fan work of (leave empty if it is your own setting) <input name="fanSetting" value={it.fan_setting ?? ''} maxlength="60" /></label>
        <p class="dim small">These belong to the listing. The published file and its SHA-256 never change; a new file is a new version (Upload a new version).</p>
        <div class="actions"><button class="primary" type="submit">Save</button><button type="button" onclick={() => (editing = false)}>Cancel</button></div>
      </form>
    {:else}
      <div class="actions">
        <button onclick={() => (editing = true)}>Edit listing</button>
        <a class="button primary" href="/upload">{it.kind === 'pack' ? 'Upload a new version' : 'Upload a new revision'}</a>
        {#if it.state === 'public'}
          <form method="POST" action="?/shelf" use:enhance><input type="hidden" name="on" value="0" /><button type="submit">Take off the shelf</button></form>
        {:else if it.state === 'withdrawn'}
          <form method="POST" action="?/shelf" use:enhance><input type="hidden" name="on" value="1" /><button type="submit">Put back on the shelf</button></form>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if it.fan_setting}
  <div class="panel fan"><strong>Unofficial fan work: {it.fan_setting}.</strong> {fanWorkNotice(it.fan_setting)}</div>
{/if}

<div class="actions">
  <a class="download" href={sse4OpenUrl(data.metaUrl)} rel="noopener">{it.kind === 'pack' ? 'Add to my campaign in SSE4' : 'Open in SSE4'}</a>
  <a class="download plain" href={data.fileUrl} data-sveltekit-reload>Download</a>
  <button onclick={copyLink}>{copied ? 'Copied' : 'Copy the link'}</button>
</div>

{#if it.kind === 'pack'}<Requires needs={it.requires} requires={data.requires} />{/if}

<dl class="panel facts">
  <dt>Made by</dt><dd>{data.maker?.display_name ?? data.maker?.handle ?? 'unknown'}</dd>
  {#if it.kind === 'pack'}
    <dt>Pack</dt><dd class="mono">{it.pack_id} {it.pack_version}</dd>
    <dt>Kind</dt><dd>{it.pack_kinds.join(', ')}{#if it.fictional} · <strong>fictional physics</strong>: its results are marked fictional wherever they are used{/if}</dd>
    <dt>Holds</dt><dd>{whatItHolds(it, 99) || 'nothing listed'}</dd>
    {#if !it.requires.length}<dt>Requires</dt><dd>no other packs</dd>{/if}
    <dt>Kernel</dt><dd class="mono">{it.kernel_range}</dd>
    <dt>Licence</dt><dd>{licenceText(it.licence_id ?? licenceIdOf(it.licence), it.licence)}</dd>
  {:else}
    {#if it.revision}<dt>Revision</dt><dd>{it.revision}</dd>{/if}
    {#if it.licence_id}<dt>Licence</dt><dd>{licenceText(it.licence_id, null)}</dd>{/if}
    <dt>Universe</dt><dd class="mono">{it.universe_root}</dd>
    <dt>Events</dt><dd>{it.event_count}</dd>
    <dt>State hash</dt><dd class="mono">{it.state_hash}</dd>
    {#if it.provides?.gm_notes}<dt>GM notes</dt><dd><strong>Included.</strong> Its maker published the GM's notes with it, for whoever runs it. Players: open it only if you don't mind spoilers.</dd>{/if}
    <dt>Made with</dt><dd>{#if it.stack.length}{#each it.stack as p, i (p.id)}<span class="mono">{p.id} {p.version}</span>{i < it.stack.length - 1 ? ', ' : ''}{/each}{:else}the built-in packs only{/if}</dd>
  {/if}
  <dt>File</dt><dd class="mono">{(it.byte_size / 1024).toFixed(0)} KB · SHA-256 {it.sha256}</dd>
  <dt>Published</dt><dd>{it.created_at.slice(0, 10)} · {it.download_count} downloads</dd>
</dl>

{#if data.versions.length > 1}
  <h2>Versions</h2>
  <ul class="versions">
    {#each data.versions as v (v.slug)}<li><a href="/v/{v.slug}" aria-current={v.slug === it.slug ? 'page' : undefined}>{v.pack_version}</a> <span class="dim">{v.created_at.slice(0, 10)}</span></li>{/each}
  </ul>
{/if}

<p class="dim small">The file is served exactly as it was published. Its SHA-256 is above, so you can check
  what you downloaded. SSE4 checks the pack again before it adds it to a campaign, and says why if it refuses one.</p>

{#if data.signedIn && !data.mine}
  {#if reportDone}<p class="dim">{reportDone}</p>
  {:else if reportOpen}
    <form class="panel" onsubmit={report}>
      <label>What is wrong?
        <select bind:value={reportReason}>
          <option value="content">Content that should not be here</option>
          <option value="copyright">It copies someone's work (logos, art, text)</option>
          <option value="spam">Spam</option>
          <option value="other">Something else</option>
        </select>
      </label>
      <label>Details <textarea bind:value={reportDetail} maxlength="2000" rows="3"></textarea></label>
      <button type="submit">Send report</button>
    </form>
  {:else}
    <button class="link" onclick={() => (reportOpen = true)}>Report this</button>
  {/if}
{/if}

{#if data.staff}
  <div class="panel staff">
    <h3>Moderation {#if data.openReports}<span class="dim">({data.openReports} open reports)</span>{/if}</h3>
    <label>Reason (goes in the log) <input bind:value={note} maxlength="500" /></label>
    <div class="actions">
      {#if it.state === 'public' || it.state === 'withdrawn'}<button onclick={() => act('hold')} disabled={!note.trim()}>Hold</button>{:else}<button onclick={() => act('restore')}>Restore</button>{/if}
      {#if it.state === 'withdrawn'}<span class="dim">Its maker took it off the shelf; only they put it back.</span>{/if}
      {#if data.openReports}<button onclick={() => act('dismiss')}>Close reports, no action</button>{/if}
      <button onclick={() => act('remove')} disabled={!note.trim()}>Remove (owner only)</button>
    </div>
    {#if staffMsg}<p class="dim">{staffMsg}</p>{/if}
    <p class="dim small">The app's starter list (on a V3 map's page) does not take SSE4 items: SSE4 pins its
      own starter packs in its build, by id, version and SHA-256.</p>
  </div>
{/if}

<style>
  h1 { margin: 0 0 6px; }
  .crumb { margin: 0 0 4px; color: var(--ink-faint); font-size: 0.9rem; }
  .lede { color: var(--ink-dim); margin: 0 0 16px; max-width: 64ch; }
  .download.plain { background: transparent; color: var(--accent); border: 1px solid var(--accent); }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 14px 0; align-items: center; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; }
  .facts dt { color: var(--ink-faint); }
  .facts dd { margin: 0; overflow-wrap: anywhere; }
  .mono { font-family: var(--font-mono); font-size: 0.9rem; }
  .fan { color: var(--ink-dim); font-size: 0.92rem; }
  .own h3 { margin: 0 0 8px; }
  .badgeline { margin: 0 0 10px; }
  .bad { color: var(--bad); }
  .dim { color: var(--ink-faint); }
  .small { font-size: 0.88rem; max-width: 68ch; }
  .versions { padding-left: 18px; }
  [aria-current='page'] { font-weight: 600; }
  label { display: block; margin: 8px 0; color: var(--ink-dim); }
  label input, label select, label textarea { display: block; width: 100%; margin-top: 4px; }
  button.link { background: none; border: none; box-shadow: none; padding: 0; color: var(--link); text-decoration: underline; cursor: pointer; }
  @media (max-width: 560px) { .facts { grid-template-columns: 1fr; } .facts dd { margin-bottom: 6px; } }
</style>
