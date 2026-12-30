<script lang="ts">
  import { PACK_ICONS } from '$lib/v4/packIcons';
  let { id, size = 16, width = 1.8 }: { id: string; size?: number | string; width?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={width}
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PACK_ICONS[id] ?? ''} /></svg>

<style>svg { display: inline-block; flex: none; vertical-align: middle; }</style>
