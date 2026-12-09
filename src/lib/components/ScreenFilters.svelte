<script lang="ts">
  // The screen filters (D-113): one hidden SVG holding a colour matrix per screen, so any picture on
  // any page can wear one with `style={screenStyle(screen)}`. The bytes are never touched.
  import { SCREEN_TINT, screenMatrix } from '$lib/v4/screens';
  const ids = Object.keys(SCREEN_TINT) as (keyof typeof SCREEN_TINT)[];
</script>

<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
  {#each ids as id (id)}
    <filter id="screen-{id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values={screenMatrix(id)} /></filter>
  {/each}
</svg>
