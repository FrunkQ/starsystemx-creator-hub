<script lang="ts">
  // THE REVIEW QUEUE. Design for SPEED, because it is manual and volume is the enemy (design 6.4).
  //
  // KEYBOARD-DRIVEN WITH UNDO. A mouse-driven queue is a queue nobody clears:
  //   A  approve      R  reject (content)     C  reject (copyright)   S  reject (spam)
  //   U  undo last    J / K  next / previous
  //
  // Every decision is written against the HASH with a reviewer and a timestamp. Never against the
  // upload, or the same bytes come back tomorrow.
  import { invalidate } from '$app/navigation';
  import { humanBytes } from '$lib/bundle/sniff';
  let { data } = $props();

  // A decided hash is hidden by FILTERING the loaded queue rather than by mutating a local copy.
  // That keeps the list reactive to a reload, and it makes undo a one-line set deletion instead of
  // splice-index bookkeeping that would drift the moment two decisions overlapped.
  let decided = $state(new Set<string>());
  let cursor = $state(0);
  let lastHash = $state<string | null>(null);
  let busy = $state(false);

  const cards = $derived(data.cards.filter((c: any) => !decided.has(c.sha256)));
  const current = $derived(cards[Math.min(cursor, Math.max(0, cards.length - 1))]);

  // WHAT THE BYTES SAY, asked for the card on screen and no other (D-76). Sixty R2 reads before the
  // page painted would answer a question about the one picture somebody is looking at.
  let facts = $state<Record<string, any> | null>(null);
  let factsFor: string | null = null;
  $effect(() => {
    const hash = current?.sha256;
    if (!hash || hash === factsFor) return;
    factsFor = hash;
    facts = null;
    fetch('/api/review/sniff/' + hash)
      .then((r) => (r.ok ? r.json() : null))
      .then((f) => { if (factsFor === hash) facts = (f as Record<string, any>) ?? null; })
      .catch(() => { if (factsFor === hash) facts = null; });
  });

  /** "A Painter (moderator)" - the pill matters, because staff uploads are not a stranger's. */
  const who = (u: any) => u?.uploader?.display_name ?? u?.uploader?.handle ?? 'unknown';

  // COVERED until asked for (D-129): what Tars would not look at, or thought was sexual or violent.
  const COVER = ['refused', 'sexual', 'violence'];
  let uncovered = $state(new Set<string>());
  const covered = (c: any) => COVER.includes(c?.check_concern) && !uncovered.has(c.sha256);

  const TARS_SAID: Record<string, string> = { fine: 'Fine to show', unsure: 'Not sure, over to you' };

  async function unlock(hash: string) {
    if (busy || !confirm('Lift the lock? The picture joins the ordinary queue, where you will see it, and the paused account is given back.')) return;
    busy = true;
    const res = await fetch('/api/review/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash }) }).catch(() => null);
    if (res?.ok) location.reload();
    else { alert('That did not save. Nothing has changed.'); busy = false; }
  }

  async function refuseLocked(hash: string) {
    if (busy || !confirm('Refuse this picture for good? It stays locked and kept, and the account stays paused.')) return;
    busy = true;
    try { await post(hash, 'banned', 'content'); location.reload(); }
    catch { alert('That did not save. Nothing has changed.'); busy = false; }
  }

  async function post(hash: string, verdict: string, reason?: string) {
    const res = await fetch('/api/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hash, verdict, reason })
    });
    if (!res.ok) throw new Error('failed');
  }

  async function decide(verdict: 'approved' | 'banned', reason?: 'content' | 'copyright' | 'spam') {
    const card = current;
    if (!card || busy) return;
    // Never approved unseen: A on a covered picture uncovers it, and the second A decides.
    if (verdict === 'approved' && covered(card)) { uncovered = new Set(uncovered).add(card.sha256); return; }
    busy = true;
    try {
      await post(card.sha256, verdict, reason);
      decided = new Set(decided).add(card.sha256);
      lastHash = card.sha256;
      if (cursor >= cards.length) cursor = Math.max(0, cards.length - 1);
      // The number circle in the banner is the layout's, and this page decides by fetch - so say
      // so, or it keeps the count it was drawn with (D-43). Not awaited: the queue on screen is
      // already right, and a reviewer should not wait for a badge.
      void invalidate('hub:counts');
    } catch {
      alert('That decision did not save. Nothing has changed.');
    } finally {
      busy = false;
    }
  }

  /**
   * Withdraw a pre-approved picture. AN ORDINARY BAN and nothing special (D-78) - the ledger keys
   * on bytes, so this takes it off every map at once, which is exactly what made pre-approval a
   * safe trade in the first place.
   */
  async function withdraw(hash: string) {
    if (busy) return;
    if (!confirm('Take this picture off every map that uses it?')) return;
    busy = true;
    try {
      await post(hash, 'banned', 'content');
      // It leaves the pre-approved list by being decided, so a reload is the honest refresh.
      location.reload();
    } catch {
      alert('That did not save. Nothing has changed.');
      busy = false;
    }
  }

  // Undo puts the hash back to novel AND back on screen. Without it the queue is a one-way door
  // and a reviewer working fast will not work fast.
  async function undo() {
    if (!lastHash || busy) return;
    busy = true;
    try {
      await post(lastHash, 'novel');
      const next = new Set(decided);
      next.delete(lastHash);
      decided = next;
      lastHash = null;
      void invalidate('hub:counts');
    } catch {
      alert('That undo did not save.');
    } finally {
      busy = false;
    }
  }

  function onkey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'a') { e.preventDefault(); decide('approved'); }
    else if (k === 'r') { e.preventDefault(); decide('banned', 'content'); }
    else if (k === 'c') { e.preventDefault(); decide('banned', 'copyright'); }
    else if (k === 's') { e.preventDefault(); decide('banned', 'spam'); }
    else if (k === 'u') { e.preventDefault(); undo(); }
    else if (k === 'j') { e.preventDefault(); cursor = Math.min(cursor + 1, cards.length - 1); }
    else if (k === 'k') { e.preventDefault(); cursor = Math.max(cursor - 1, 0); }
  }
</script>

<svelte:window onkeydown={onkey} />
<svelte:head><title>Review queue</title><meta name="robots" content="noindex" /></svelte:head>

<h1>Review queue</h1>
<p class="lede">
  {cards.length} unreviewed {cards.length === 1 ? 'image' : 'images'}.
  Only novel bytes appear here - anything already approved never comes back.
</p>
<p class="v4-note"><strong>SSE4:</strong> the pictures on a pack's or campaign's page, its postcards among them, come to this queue like any other. The item itself is moderated from its own page or its maker's Explorers page: hold, restore, remove.</p>
{#if data.tars}
  <div class="panel tars">
    {#if data.tars.mode === 'live'}
      <p><strong>Tars looks first.</strong> Pictures he is sure about are out, listed below. Anything he was not sure about is here.</p>
    {:else}
      <p><strong>Tars's trial: {data.tars.looked} of {data.tars.size} pictures looked at.</strong> His answer is only recorded. Every picture still waits for you.</p>
    {/if}
    {#if data.tars.looked}
      <p class="muted">
        You have decided {data.tars.decided} of the trial's pictures and he agreed on {data.tars.agreed}.
        He would have let out {data.tars.wouldHavePassedRefused} that you refused, and left you {data.tars.leftButApproved} that you approved.
        Cost so far about ${data.tars.costUsd.toFixed(2)}.
      </p>
    {/if}
    {#if !data.tars.ready}<p class="bad-text">He is not looking: the store has no Anthropic key yet.</p>{/if}
  </div>
{/if}

<!-- LOCKED (D-129): suspected child sexual abuse material. No preview, no thumbnail, no caption, here or anywhere. -->
{#each data.locked as l (l.sha256)}
  <section class="panel locked">
    <h2>Something serious needs you</h2>
    <p>Tars thinks a picture may show child sexual abuse. He can be wrong. It is locked: nobody can open it, you included, and it is kept as it is. The account that sent it is paused.</p>
    <ol>
      <li>Do not try to open it, copy it, or send it to anyone, including Claude.</li>
      <li>Report it to the National Crime Agency through its online reporting portal for providers. The <a href="https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/duty-to-report-child-sexual-exploitation-and-abuse-csea-content-know-the-rules-and-how-to-comply" rel="noopener noreferrer" target="_blank">Ofcom page</a> says how, and how fast. If a child is in danger now, call 999.</li>
      <li>Give them the file's id and the time below, and who sent it.</li>
      {#if l.uses.some((u: any) => u.where === 'listing')}<li><strong>If it is a pack's postcard, the pack's own file still holds it.</strong> Hold the pack from its page. You do not need to open the file.</li>{/if}
    </ol>
    <dl>
      <dt>File id</dt><dd class="mono">{l.sha256}</dd>
      <dt>Locked</dt><dd>{l.locked_at}</dd>
      {#each l.uses as u}
        <dt>Sent by</dt><dd>{#if u.uploader}<a href="/admin/explorers/{u.uploader.handle}">{who(u)}</a> ({u.uploader.state}){:else}unknown{/if}, on <a href={u.href}>{u.title}</a></dd>
      {/each}
    </dl>
    {#if data.owner}
      <div class="actions">
        <button class="danger" onclick={() => refuseLocked(l.sha256)} disabled={busy}>Refuse it, keep it locked</button>
        <button onclick={() => unlock(l.sha256)} disabled={busy}>It is a mistake: lift the lock</button>
      </div>
    {:else}
      <p class="muted">Only the owner can act on this.</p>
    {/if}
  </section>
{/each}

<p class="keys">
  <kbd>A</kbd> approve &nbsp; <kbd>R</kbd> reject: content &nbsp; <kbd>C</kbd> copyright &nbsp;
  <kbd>S</kbd> spam &nbsp; <kbd>U</kbd> undo &nbsp; <kbd>J</kbd>/<kbd>K</kbd> move
</p>

{#if !cards.length}
  <div class="panel"><p>Nothing waiting. The queue holds only novel images, so this is the normal state.</p></div>
{/if}

{#if cards.length}
  <div class="review">
    <div class="stage">
      <!-- The single privileged serve route: the one place an unreviewed asset is shown. -->
      {#if covered(current)}
        <button onclick={() => (uncovered = new Set(uncovered).add(current.sha256))}>Covered: {current.check_reason ?? 'Tars was not sure.'}<br /><strong>Show it</strong></button>
      {:else}
        <img src="/private/asset/{current.sha256}" alt="Unreviewed upload awaiting review" />
      {/if}
    </div>
    <aside>
      {#if current.check_at}
        <!-- Folded while the trial runs, so his answer does not make yours. -->
        <details class="said" open={data.tars?.mode === 'live'}>
          <summary>What Tars said</summary>
          <p><strong>{TARS_SAID[current.check_answer ?? ''] ?? 'He has not answered'}</strong>{#if current.check_reason}: {current.check_reason}{/if}</p>
        </details>
      {/if}
      <h2>Claimed provenance</h2>
      {#if !current.claims.length}
        <p class="bad-text">Nothing recorded at all.</p>
      {/if}
      {#each current.claims as c}
        <dl>
          {#if c.title}<dt>Title</dt><dd>{c.title}</dd>{/if}
          {#if c.credit}<dt>Credit</dt><dd>{c.credit}</dd>{/if}
          {#if c.license}<dt>Licence</dt><dd>{c.license}</dd>{/if}
          {#if c.source_url}<dt>Source</dt><dd><a href={c.source_url} rel="noopener nofollow">{c.source_url}</a></dd>{/if}
        </dl>
        {#if c.cc_by_breach}
          <p class="bad-text">CC-BY with no credit recorded - the author must be named.</p>
        {/if}
      {/each}

      <h2>The file</h2>
      <dl class="facts">
        {#if current.filename}<dt>Name</dt><dd class="mono">{current.filename}</dd>{/if}
        <dt>Declared</dt><dd class="mono">{current.mime ?? 'nothing'}</dd>
        <dt>Size</dt><dd>{humanBytes(current.byte_size)}</dd>
        <dt>Bytes say</dt>
        <dd>
          {#if !facts}
            <span class="muted">looking...</span>
          {:else if facts.format}
            {facts.format}
          {:else if facts.readable === false}
            <span class="bad-text">the stored object is missing</span>
          {:else}
            <span class="muted">not a format the hub recognises</span>
          {/if}
        </dd>
      </dl>
      {#if facts?.mismatch}
        <!-- THE ONE SIGNAL WORTH INTERRUPTING FOR. Everything else on this card is a claim - the
             name came out of a stranger's zip and the type came off that name. This is the bytes
             disagreeing with both. -->
        <p class="bad-text">
          The bytes say <strong>{facts.format}</strong>, which is not what this file claims to be.
        </p>
      {/if}

      <h2>Who and where</h2>
      <ul class="uses">
        {#each current.uses as u}
          <li>
            <a href={u.href} rel="noopener">{u.title}</a>
            <span class="muted">by</span>
            {#if u.uploader}
              <a href="/admin/explorers/{u.uploader.handle}">{who(u)}</a>
              {#if u.uploader.role !== 'user'}
                <span class="role" class:mod={u.uploader.role === 'moderator'}>{u.uploader.role}</span>
              {/if}
              {#if u.uploader.state !== 'active'}
                <span class="tag warn">{u.uploader.state}</span>
              {/if}
            {:else}
              <span class="muted">an unknown explorer</span>
            {/if}
            {#if u.caption}<br /><span class="muted">"{u.caption}"</span>{/if}
          </li>
        {/each}
      </ul>

      <h2>Signals</h2>
      <p class="muted">
        {current.usage_count} {current.usage_count === 1 ? 'map' : 'maps'} waiting.
        {current.report_count} reports.
        {current.flagged ? 'Flagged by upload pattern.' : ''}
      </p>

      <div class="actions">
        <button class="primary" onclick={() => decide('approved')} disabled={busy}>Approve (A)</button>
        <button class="danger" onclick={() => decide('banned', 'content')} disabled={busy}>Content (R)</button>
        <button class="danger" onclick={() => decide('banned', 'copyright')} disabled={busy}>Copyright (C)</button>
        <button class="danger" onclick={() => decide('banned', 'spam')} disabled={busy}>Spam (S)</button>
        <button onclick={undo} disabled={!lastHash || busy}>Undo (U)</button>
      </div>
    </aside>
  </div>

  <!-- ============================================================================================
       THE REST OF THE QUEUE, VISIBLE (owner, 2026-09-10: "The queue only shows the first image and
       it would be great if it thumbnailed the rest below with who uploaded them and which map they
       are associated with").
       
       It is not decoration: a reviewer who can see the next eight can tell a batch of one person's
       screenshots from eight unrelated uploads, and that changes how they read the one in front of
       them. Clicking moves the cursor rather than opening anything - this page is a queue, and
       leaving it to come back is what makes a queue not get cleared.
       ============================================================================================ -->
  {#if cards.length > 1}
    <h2 class="strip-head">Waiting behind it</h2>
    <div class="strip">
      {#each cards as c, i (c.sha256)}
        <button class="thumb" class:on={i === cursor} onclick={() => (cursor = i)}
                title="{c.filename ?? c.sha256.slice(0, 12)} - {c.uses.length} {c.uses.length === 1 ? 'page' : 'pages'}">
          <img class:covered={covered(c)} src="/private/asset/{c.sha256}" alt="" loading="lazy" />
          <span class="cap">
            {#if c.uses[0]}
              <strong>{who(c.uses[0])}</strong>
              <span class="map">{c.uses[0].title}</span>
            {:else}
              <span class="map">not on a page yet</span>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}
{/if}

<!-- ============================================================================================
     ALREADY OUT, NOBODY HAS LOOKED (D-78). The owner's condition for pre-approval was exactly this:
     "they will still appear on my review list (as pre-approved) and I still have the same control
     to withdraw them." Trust reorders the review; it does not remove it.

     Separate from the queue above, because these are not WAITING for a decision - they are live,
     and the question is different: not "may this go out" but "should this have".
     ============================================================================================ -->
{#if data.preApproved?.length}
  <h2 class="strip-head">Went out on trust · {data.preApproved.length}</h2>
  <p class="muted pre-note">
    Approved on arrival because the uploader is trusted, and live now. Nobody has looked at these.
    Banning one takes it off every map at once, exactly as it always did.
  </p>
  <div class="strip">
    {#each data.preApproved as c (c.sha256)}
      <div class="thumb pre">
        <img src="/private/asset/{c.sha256}" alt="" loading="lazy" />
        <span class="cap">
          {#if c.flagged && c.check_reason}<span class="bad-text">Tars was not sure: {c.check_reason}</span>{/if}
          {#if c.uses[0]}
            <strong>{who(c.uses[0])}</strong>
            <span class="map">{c.uses[0].title}</span>
          {/if}
        </span>
        <span class="pre-acts">
          <button class="danger" onclick={() => withdraw(c.sha256)} disabled={busy}>Withdraw</button>
        </span>
      </div>
    {/each}
  </div>
{/if}

<!-- OUT ON TARS'S WORD (D-129). The same power over these as over anything else: one press takes it down. -->
{#if data.passed.length}
  <h2 class="strip-head">Passed by Tars · {data.passed.length}</h2>
  <p class="muted pre-note">He was sure about these and they are live. Taking one down takes it off every page at once.</p>
  <div class="strip">
    {#each data.passed as c (c.sha256)}
      <div class="thumb pre">
        <img src="/private/asset/{c.sha256}" alt="" loading="lazy" />
        <span class="cap">
          {#if c.uses[0]}<strong>{who(c.uses[0])}</strong><span class="map">{c.uses[0].title}</span>{/if}
          {#if c.check_reason}<span class="map">{c.check_reason}</span>{/if}
        </span>
        <span class="pre-acts"><button class="danger" onclick={() => withdraw(c.sha256)} disabled={busy}>Take down</button></span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .tars { margin: 0 0 14px; }
  .tars p { margin: 0 0 4px; }
  .locked { border-color: var(--bad); margin: 0 0 18px; }
  .locked h2 { margin: 0 0 6px; color: var(--bad); font-size: 1.1rem; }
  .locked ol { margin: 0 0 12px; padding-left: 20px; }
  .said { font-size: 0.9rem; margin: 0 0 10px; }
  .said p { margin: 4px 0 0; }
  .thumb img.covered { filter: blur(18px); }
  .v4-note { color: var(--ink-dim); font-size: 0.9rem; margin: 0 0 14px; max-width: 72ch; }
  h1 { margin: 0 0 4px; }
  .lede { color: var(--ink-dim); margin: 0 0 8px; }
  .keys { color: var(--ink-faint); font-size: 0.88rem; margin: 0 0 20px; }
  kbd {
    background: var(--panel-2); border: 1px solid var(--edge);
    border-radius: var(--radius); padding: 1px 6px; font-size: 0.85em;
  }
  .review { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(260px, 1fr); gap: 20px; }
  @media (max-width: 780px) { .review { grid-template-columns: 1fr; } }
  .stage {
    background: #05070c; border: 1px solid var(--edge); border-radius: var(--radius);
    display: grid; place-items: center; min-height: 320px; padding: 10px;
  }
  .stage img { max-width: 100%; max-height: 62vh; display: block; }
  aside h2 { font-size: 0.95rem; margin: 16px 0 6px; color: var(--ink-faint); }
  aside h2:first-child { margin-top: 0; }
  dl { margin: 0 0 8px; display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; font-size: 0.9rem; }
  dt { color: var(--ink-faint); }
  dd { margin: 0; overflow-wrap: anywhere; }
  ul { margin: 0; padding-left: 18px; font-size: 0.9rem; }
  .muted { color: var(--ink-dim); font-size: 0.9rem; }
  .bad-text { color: var(--bad); font-size: 0.9rem; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
  /* The file facts, as a definition list so the labels line up and the values can be long. */
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0 0 10px; font-size: 0.9rem; }
  .facts dt { color: var(--ink-faint); }
  .facts dd { margin: 0; }
  .mono { font-family: var(--font-mono); font-size: 0.85rem; word-break: break-all; }
  .uses { list-style: none; padding: 0; margin: 0; }
  .uses li { margin: 0 0 4px; }
  /* The banner's two colours, so a role reads the same wherever it appears (D-74). */
  .role {
    font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.07em; font-weight: 700;
    padding: 1px 6px; border-radius: var(--radius); margin-left: 4px;
    background: var(--warn); color: var(--accent-ink);
  }
  .role.mod { background: var(--accent); }
  .tag.warn { border-color: var(--warn); color: var(--warn); }

  .strip-head { margin: 26px 0 10px; font-size: 1rem; }
  .strip { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
  .thumb {
    padding: 0; background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius);
    overflow: hidden; cursor: pointer; text-align: left; display: block;
  }
  .thumb.on { border-color: var(--accent); }
  .thumb img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; display: block; background: var(--panel-2); }
  .cap { display: block; padding: 6px 8px; font-size: 0.78rem; line-height: 1.35; }
  .cap strong { display: block; color: var(--ink); font-weight: 600; }
  .cap .map { color: var(--ink-faint); }
  .pre-note { margin: 0 0 12px; font-size: 0.9rem; max-width: 78ch; }
  .thumb.pre { border-color: var(--warn); cursor: default; }
  .pre-acts { display: block; padding: 0 8px 8px; }
  .pre-acts button { width: 100%; font-size: 0.8rem; padding: 4px 8px; }
</style>
