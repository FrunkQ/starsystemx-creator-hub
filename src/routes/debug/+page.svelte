<script lang="ts">
  // SEND A FILE PRIVATELY (D-118). For a signed-in explorer: a save or any file that shows a problem, sent straight to
  // Alex and Tars and nobody else. The one-shot links Alex sends (/debug/<token>) still work without an account.
  import { enhance } from '$app/forms';
  import { formatBytes } from '$lib/bundle/facets';
  let { data, form } = $props();
  let busy = $state(false);
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
</script>

<svelte:head><title>Send a file privately</title><meta name="robots" content="noindex" /></svelte:head>

<h1>Send a file privately</h1>

{#if !data.signedIn}
  <p>Sign in to send a save or another file that shows a problem. Only Alex and Tars, the support AI, can open it.</p>
  <p><a class="button primary" href="/login?next=/debug">Sign in</a></p>
  <p class="muted small">If Alex sent you a link for a file, use that link instead: it needs no account.</p>
{:else}
  <div class="panel notice">
    <h3>What happens to this file</h3>
    <p>
      It goes straight to Alex and Tars for bug fixing. <strong>It is not published, not added to the library, and not
      shown to anyone else.</strong> It is not checked or processed either, since the file that broke something usually
      cannot be. Only send it if you are happy for them to read it, GM notes and all. It is deleted after
      {data.retentionDays} days, and you can delete it yourself below at any time.
    </p>
  </div>

  {#if form?.sent}<p class="ok">Sent: {form.sent}. Thank you.</p>{/if}
  {#if form?.removed}<p class="ok">Deleted.</p>{/if}
  {#if form?.message}<p class="bad">{form.message}</p>{/if}

  {#if data.why}
    <p class="bad">{data.why}</p>
  {:else if !data.open}
    <p class="muted">Explorers is not taking files just now.</p>
  {:else}
    <form class="panel" method="POST" action="?/send" enctype="multipart/form-data"
          use:enhance={() => { busy = true; return async ({ update }) => { await update(); busy = false; }; }}>
      <label>The file
        <input type="file" name="file" required />
      </label>
      <label>Which report is it for? <span class="muted small">optional</span>
        <select name="report">
          <option value="">None of them</option>
          {#each data.reports as r (r.code)}<option value={r.code} selected={r.code === data.chosen}>{r.title} ({r.code})</option>{/each}
        </select>
      </label>
      <label>What went wrong? <span class="muted small">optional, but it helps</span>
        <textarea name="note" rows="3" maxlength="1000" placeholder="It froze when I opened the third system, on Firefox."></textarea>
      </label>
      <p class="muted small">
        Up to {formatBytes(data.allowance.maxBytes)} each, {data.allowance.perDay} a day{#if data.trusted}, as a trusted
        explorer: your files are fast-tracked{/if}.
      </p>
      <button class="primary" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send it'}</button>
    </form>
  {/if}

  <h2>What you sent</h2>
  {#if !data.files.length}
    <p class="muted">Nothing yet.</p>
  {:else}
    <table>
      <thead><tr><th>File</th><th>Size</th><th>Sent</th><th>Report</th><th></th></tr></thead>
      <tbody>
        {#each data.files as f (f.id)}
          <tr>
            <td>{f.name}</td>
            <td>{formatBytes(f.size)}</td>
            <td>{when(f.sent)}</td>
            <td>{f.report ?? ''}</td>
            <td>
              <form method="POST" action="?/remove">
                <input type="hidden" name="id" value={f.id} />
                <button class="danger" type="submit">Delete</button>
              </form>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  <p class="small"><a href="/reports">Your reports</a></p>
{/if}

<style>
  h1 { margin: 0 0 12px; }
  label { display: block; margin: 0.6rem 0; color: var(--ink-dim); }
  input[type='file'], textarea, select { display: block; width: 100%; margin-top: 0.25rem; }
  table { width: 100%; }
</style>
