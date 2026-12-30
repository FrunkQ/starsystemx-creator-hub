<script lang="ts">
  // A front cover (D-125): a picture, or a drawing when there is none, with the name set on it.
  import type { CoverArt } from '$lib/v4/covers';
  let { title, image, art, style = '' }: { title: string; image: string | null; art: CoverArt; style?: string } = $props();
  const rings = [60, 132, 204, 276, 348, 420, 492, 564, 636];
  const lines = Array.from({ length: 24 }, (_, i) => i * 52);
</script>

<span class="cover {image ? 'photo' : art}">
  {#if image}
    <img src={image} alt="" loading="lazy" {style} />
  {:else}
    <svg viewBox="0 0 1200 630" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {#if art === 'blueprint'}
        {#each lines as x (x)}<path class="faint" d="M{x} 0V630M0 {x}H1200" />{/each}
        <g class="draw">
          <path d="M210 240h70l30-40h70v120h-70l-30-40h-70zM380 235h360v50H380zM470 235v-70h90v70M470 285v70h90v-70M600 235v-70h90v70M600 285v70h90v-70M740 190h120v140H740zM860 215l110 20v50l-110 20z" />
          <path d="M200 400h780M200 388v24M980 388v24" />
        </g>
      {:else if art === 'quote'}
        <path class="mark" d="M330 330c-80 0-130-50-130-120S260 80 370 70l12 40c-60 12-92 44-92 74 60-6 116 24 116 78 0 40-32 68-76 68zM640 330c-80 0-130-50-130-120S570 80 680 70l12 40c-60 12-92 44-92 74 60-6 116 24 116 78 0 40-32 68-76 68z" />
      {:else}
        {#each rings as r (r)}<ellipse class="ring" cx="860" cy="250" rx={r} ry={r * 0.45} />{/each}
        <circle class="star" cx="860" cy="250" r="20" />
        <g class="world"><circle cx="1010" cy="207" r="9" /><circle cx="650" cy="223" r="12" /><circle cx="1165" cy="339" r="16" /><circle cx="436" cy="309" r="13" /></g>
      {/if}
    </svg>
  {/if}
  <strong>{title}</strong>
</span>

<style>
  /* A cover is a picture, so its colours are its own in the light and the dark theme. */
  .cover { position: relative; display: block; aspect-ratio: 1200 / 630; overflow: hidden; background: #13202b; }
  .cover.blueprint { background: #1c4f8f; }
  .cover.quote { background: #6b2f1c; }
  .cover::after { content: ''; position: absolute; inset: 48% 0 0; background: linear-gradient(transparent, #0a1016d9 80%); }
  img, svg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  strong { position: absolute; z-index: 1; left: 16px; right: 16px; bottom: 13px; color: #fff; font-family: var(--font-display);
    font-size: 1.5rem; font-weight: 600; line-height: 1.1; text-shadow: 0 1px 6px #000a; }
  :global(a:hover) strong { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
  .faint { stroke: #fff3; }
  .draw { fill: none; stroke: #fff; stroke-width: 4; }
  .mark { fill: #f0c9a8; }
  .ring { fill: none; stroke: #6d8798; stroke-width: 2; }
  .star { fill: #f3d9a0; }
  .world { fill: #e8916a; }
</style>
