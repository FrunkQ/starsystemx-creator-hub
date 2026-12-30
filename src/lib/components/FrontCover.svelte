<script lang="ts">
  // A front cover (D-125, D-126): a picture with the name on it and an icon for each kind of thing inside. A pack
  // with no picture at all gets its main kind's icon, drawn large.
  import type { PackType } from '$lib/v4/packIcons';
  import PackIcon from './PackIcon.svelte';
  let { title, image, types = [], style = '', bare = false }: { title: string; image: string | null; types?: PackType[]; style?: string; bare?: boolean } = $props();
  const main = $derived(types[0]?.id ?? 'setting');
</script>

<span class="cover {image ? 'photo' : main}" class:bare>
  {#if image}
    <img src={image} alt="" loading="lazy" {style} />
  {:else}
    <span class="big">{#each types.length ? types.slice(0, 3) : [{ id: main }] as t (t.id)}<PackIcon id={t.id} size="100%" width={0.9} />{/each}</span>
  {/if}
  {#if types.length}
    <!-- One or two kinds fit with their words; more would cover the picture, so they are icons, named on hover and to a screen reader. -->
    <span class="types">{#each types as t (t.id)}<span title="{t.words}: {t.line}"><PackIcon id={t.id} size={types.length > 2 ? 17 : 15} /><span class:sr={types.length > 2}>{t.words}</span></span>{/each}</span>
  {/if}
  {#if !bare}<strong>{title}</strong>{/if}
</span>

<style>
  /* A cover is a picture, so its colours are its own in the light and the dark theme. */
  .cover { position: relative; display: block; aspect-ratio: 1200 / 630; overflow: hidden; background: #1f4b5c; color: #fff; }
  .cover.constructs { background: #1c4f8f; }
  .cover.parts { background: #3b4a57; }
  .cover.physics { background: #6b2f1c; }
  .cover.looks { background: #5a3576; }
  .cover.game-system { background: #7a2436; }
  .cover.campaign { background: #2c5a3c; }
  .cover.photo { background: #13202b; }
  .cover:not(.bare)::after { content: ''; position: absolute; inset: 52% 0 0; background: linear-gradient(transparent, #0a1016d9 85%); }
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .big { position: absolute; inset: 17% 8% 27%; display: flex; justify-content: center; gap: 6%; opacity: 0.92; }
  .big :global(svg) { width: auto; height: 100%; aspect-ratio: 1; min-width: 0; flex: 0 1 auto; }
  .types { position: absolute; z-index: 1; left: 10px; top: 10px; right: 10px; display: flex; flex-wrap: wrap; gap: 5px; }
  .types > span { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px 2px 6px; border-radius: 4px; background: #0a1016b8; font-size: 0.8rem; line-height: 1.4; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  strong { position: absolute; z-index: 1; left: 16px; right: 16px; bottom: 13px; color: #fff; font-family: var(--font-display);
    font-size: 1.5rem; font-weight: 600; line-height: 1.1; text-shadow: 0 1px 6px #000a; }
  :global(a:hover) strong { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
</style>
