<script lang="ts">
  // YOUR REPORTS (D-116). The same list SSE4 shows in Help > My reports: what you sent, where it stands, and what Tars
  // said, with a box to answer. Tars files each report on GitHub under his own name, crediting your handle; you never
  // need a GitHub account.
  let { data, form } = $props();
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
</script>

<svelte:head><title>Your reports</title><meta name="robots" content="noindex" /></svelte:head>

<h1>Your reports</h1>

{#if !data.signedIn}
  <p>Sign in to send a problem or an idea and follow what happens to it. No GitHub account needed.</p>
  <p><a class="button primary" href="/login?next=/reports">Sign in</a></p>
  <p class="muted small">Or use the <a href="https://github.com/FrunkQ/starsystemx-creator-hub/issues/new/choose" target="_blank" rel="noopener">GitHub forms</a> if you have an account there.</p>
{:else}
  <p class="muted">
    Tars, the StarSystemX support AI, reads every report within a few hours, files it on GitHub under his own name
    with your handle, and replies here. In Star System Explorer 4 the same list is in Help, under My reports.
  </p>

  {#if form?.sent}<p class="ok">Sent. Tars picks it up within a few hours (report code {form.sent}).</p>{/if}
  {#if form?.answered}<p class="ok">Your answer is on its way to Tars.</p>{/if}
  {#if form?.message}<p class="bad">{form.message}</p>{/if}

  {#if data.why}
    <p class="bad">{data.why}</p>
  {:else if !data.open}
    <p class="muted">Explorers is not taking reports just now. The <a href="https://github.com/FrunkQ/starsystemx-creator-hub/issues/new/choose" target="_blank" rel="noopener">GitHub forms</a> still work.</p>
  {:else}
    <form class="panel" method="POST" action="?/send">
      <h2>Send a report</h2>
      <label>About
        <select name="product">
          {#each Object.entries(data.products) as [value, label]}<option {value}>{label}</option>{/each}
        </select>
      </label>
      <label>Kind
        <select name="kind">
          {#each Object.entries(data.kinds) as [value, label]}<option {value}>{label}</option>{/each}
        </select>
      </label>
      <label>What happened, or what would you like?
        <textarea name="what" rows="4" required maxlength="6000">{form && 'what' in form ? form.what : ''}</textarea>
      </label>
      <label>What did you expect, or what would it help with?
        <textarea name="expected" rows="3" maxlength="3000">{form && 'expected' in form ? form.expected : ''}</textarea>
      </label>
      <label>Browser and where you were (optional)
        <input name="context" maxlength="7000" />
      </label>
      <p class="muted small">
        Reports are public on GitHub, under your Explorers handle: leave out anything you would not share. Up to
        {data.allowance} a day. A save or file that shows the problem can go <a href="/debug">privately</a>
        afterwards: only Alex and Tars can open it.
      </p>
      <button class="primary" type="submit">Send</button>
    </form>
  {/if}

  <h2>Sent</h2>
  {#if !data.reports.length}
    <p class="muted">Nothing sent yet.</p>
  {/if}
  {#each data.reports as r (r.code)}
    <article class="panel report">
      <h3>{r.title}</h3>
      <p class="small">
        <strong>{r.stateWords}</strong>{#if r.bin} · in {r.bin}{/if} · sent {when(r.sent)}
        {#if r.url} · <a href={r.url} target="_blank" rel="noopener">on GitHub (#{r.number})</a>{/if}
      </p>
      {#each r.notes as n}
        <div class="note" class:tars={n.from === 'tars'}>
          <p class="small muted">{n.from === 'tars' ? 'Tars' : 'You'}, {when(n.at)}{#if n.from === 'you' && !n.carried} · waiting for Tars to carry it over{/if}</p>
          <p class="body">{n.body}</p>
        </div>
      {/each}
      {#if r.files.length}
        <p class="small muted">Sent privately with it: {r.files.map((f) => f.name).join(', ')}</p>
      {/if}
      {#if !data.why}
        <p class="small"><a href="/debug?report={r.code}">Send a file privately for this report</a></p>
        <form method="POST" action="?/answer">
          <input type="hidden" name="code" value={r.code} />
          <textarea name="body" rows="2" maxlength="3000" placeholder={r.state === 'fixed-in-beta' || r.state === 'released' ? 'Still broken? Say what you still see.' : 'Answer Tars, or add more'}></textarea>
          <button type="submit">Send answer</button>
        </form>
      {/if}
    </article>
  {/each}
{/if}

<style>
  label { display: block; margin: 0.6rem 0; }
  textarea, input, select { display: block; width: 100%; margin-top: 0.25rem; }
  .report { margin: 1rem 0; }
  .note { border-left: 3px solid var(--line, #444); padding-left: 0.75rem; margin: 0.5rem 0; }
  .note.tars { border-left-color: var(--accent, #6af); }
  .note .body { white-space: pre-wrap; margin: 0.2rem 0; }
</style>
