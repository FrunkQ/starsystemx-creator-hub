// THE STORE'S OWN CARD FOR AN SSE4 LISTING (D-111): every listing has a picture from the first minute.
//
// The owner, 9 Dec 2026: "we do need 'an image'... explorers had a cool 'system image' we can copy that
// and also add 'mini ships' or symbology for more esoteric packs." The richer picture (the campaign's
// system as the GM sees it, real ships from their designs) is drawn by SSE4, which has the kernel and
// the renderer, and sent with the push. This card is the floor under it: drawn here, from what the
// store knows, for every listing, including web uploads and items published before pictures existed.
//
// Same rules as the V3 card (generate.ts, D-21): deterministic (every position from a hash of the
// listing's own words), honest (it says what it holds, it never pretends to show a world), and drawn
// by the hub, so it skips the review queue.
//
// THE MOTIF says what kind of thing it is, at a glance:
//   ships     a small fleet of silhouettes, one per design (up to 9), sized by mass when published
//   campaign  a star with orbits, the "system image" look
//   physics   nested orbits round a nucleus (an atom)
//   rules     a hex grid with a die
//   looks     swatches
//   anything else (a setting, a vocabulary) a scatter of labelled stars
import { Raster, type RGB } from './raster';
import { drawText, fold, textWidth, wrapLines } from './font';
import { encodePng } from './png';
import { PALETTE, fnv, COVER_W, COVER_H } from './generate';

export type CardMotif = 'ships' | 'campaign' | 'physics' | 'rules' | 'looks' | 'stars';

export interface CardFacts {
  title: string;
  creator: string | null;
  /** The line of what it holds ("3 ships, 12 parts" or "Campaign, revision 2, 1,204 events"). */
  line: string;
  label: string;
  motif: CardMotif;
  /** Ship silhouettes: a name and a relative size (mass when known). */
  ships: { name: string; size: number | null }[];
  fan: boolean;
  /** The screen it is drawn on (D-113): one of the cover palettes; night when left out. */
  screen?: 'night' | 'amber' | 'mono' | 'green';
}

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which motif a listing gets, from its kind, its pack kinds and its contents keys. */
export function motifOf(kind: 'pack' | 'campaign', packKinds: string[], contentKeys: string[]): CardMotif {
  if (kind === 'campaign') return 'campaign';
  if (contentKeys.includes('designs')) return 'ships';
  if (packKinds.includes('physics') || packKinds.includes('base-physics')) return 'physics';
  if (packKinds.includes('game-system')) return 'rules';
  if (packKinds.includes('presentation') || packKinds.includes('suite')) return 'looks';
  if (contentKeys.includes('palette')) return 'ships';
  return 'stars';
}

/** A ship in profile, pointing right: hull, bridge, engine glow. `s` is its length in pixels. */
function ship(r: Raster, x: number, y: number, s: number, c: RGB, glow: RGB, seed: number) {
  const rand = rng(seed);
  const h = s * (0.18 + rand() * 0.12);
  const nose = x + s / 2;
  const tail = x - s / 2;
  // Hull: a tapered body of stacked strips, then the nose.
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const w = h * (1 - 0.7 * t * t);
    r.rect(tail + t * s * 0.82, y - w / 2, s * 0.09, w, c, 0.95);
  }
  r.line(tail + s * 0.82, y - h * 0.15, nose, y, Math.max(1.5, h * 0.18), c, 0.95);
  r.line(tail + s * 0.82, y + h * 0.15, nose, y, Math.max(1.5, h * 0.18), c, 0.95);
  // Fins or pods, from the seed.
  if (rand() > 0.4) {
    r.line(tail + s * 0.15, y - h / 2, tail - s * 0.02, y - h * 1.0, Math.max(1.5, h * 0.12), c, 0.9);
    r.line(tail + s * 0.15, y + h / 2, tail - s * 0.02, y + h * 1.0, Math.max(1.5, h * 0.12), c, 0.9);
  } else {
    r.rect(tail + s * 0.2, y - h * 0.95, s * 0.3, h * 0.25, c, 0.9);
    r.rect(tail + s * 0.2, y + h * 0.7, s * 0.3, h * 0.25, c, 0.9);
  }
  r.glow(tail - s * 0.04, y, h * 0.9, glow, 0.55);
  r.circle(tail - s * 0.02, y, Math.max(1.5, h * 0.22), glow, 0.9);
}

export function renderV4Card(f: CardFacts): Uint8Array {
  const p = PALETTE[f.screen ?? 'night'] ?? PALETTE.night;
  const r = new Raster(COVER_W, COVER_H);
  r.gradient(p.bgTop, p.bgBottom);
  const seed = fnv(f.title + '|' + (f.creator ?? ''));
  const rand = rng(seed);
  for (let i = 0; i < 140; i++) {
    const x = rand() * COVER_W, y = rand() * COVER_H, b = rand();
    r.circle(x, y, 0.6 + b * 1.2, p.star, 0.25 + b * 0.5);
  }

  // The motif, on the right two thirds.
  const cx = 820, cy = 330;
  if (f.motif === 'ships') {
    const list = f.ships.slice(0, 9);
    if (!list.length) list.push({ name: '', size: null });
    const sizes = list.map((s) => (s.size && s.size > 0 ? Math.cbrt(s.size) : 1));
    const big = Math.max(...sizes);
    const cols = list.length > 4 ? 3 : list.length > 1 ? 2 : 1;
    const rows = Math.ceil(list.length / cols);
    list.forEach((s, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const x = 560 + (col + 0.5) * (560 / cols) + (row % 2) * 30;
      const y = 150 + (row + 0.5) * (330 / rows);
      const len = Math.max(110, (420 / cols) * (0.45 + 0.55 * (sizes[i] / big)));
      ship(r, x, y, len, p.ink, p.accent, fnv(s.name || String(i)) ^ seed);
    });
  } else if (f.motif === 'campaign' || f.motif === 'stars') {
    r.glow(cx, cy, 90, p.star, 0.5);
    r.circle(cx, cy, 34, p.star, 1);
    const n = f.motif === 'campaign' ? 5 : 0;
    for (let i = 0; i < n; i++) {
      const rad = 70 + i * 42;
      r.ring(cx, cy, rad, 1.2, p.edge, 0.9, 0.42);
      const a = rand() * Math.PI * 2;
      r.circle(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.42, 5 + rand() * 9, i % 2 ? p.accent : p.warn, 1);
    }
    if (f.motif === 'stars') {
      for (let i = 0; i < 9; i++) {
        const x = 580 + rand() * 520, y = 120 + rand() * 380;
        r.glow(x, y, 16, p.star, 0.35);
        r.circle(x, y, 3 + rand() * 3, p.ink, 1);
      }
    }
  } else if (f.motif === 'physics') {
    r.glow(cx, cy, 50, p.warn, 0.6);
    r.circle(cx, cy, 18, p.warn, 1);
    for (let i = 0; i < 3; i++) {
      // Three tilted ellipses, drawn as rings squashed and rotated by sampling points.
      const tilt = (i * Math.PI) / 3;
      let px = 0, py = 0;
      for (let k = 0; k <= 120; k++) {
        const t = (k / 120) * Math.PI * 2;
        const ex = Math.cos(t) * 200, ey = Math.sin(t) * 70;
        const x = cx + ex * Math.cos(tilt) - ey * Math.sin(tilt);
        const y = cy + ex * Math.sin(tilt) + ey * Math.cos(tilt);
        if (k) r.line(px, py, x, y, 2, p.accent, 0.85);
        px = x; py = y;
      }
      const t = rand() * Math.PI * 2;
      const ex = Math.cos(t) * 200, ey = Math.sin(t) * 70;
      r.circle(cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt), 8, p.ink, 1);
    }
  } else if (f.motif === 'rules') {
    const s = 34;
    for (let q = -4; q <= 4; q++) for (let k = -3; k <= 3; k++) {
      const x = cx + s * 1.5 * q, y = cy + s * Math.sqrt(3) * (k + (q % 2 ? 0.5 : 0));
      if (x < 560 || x > 1140 || y < 90 || y > 560) continue;
      let px = 0, py = 0;
      for (let v = 0; v <= 6; v++) {
        const a = (v / 6) * Math.PI * 2;
        const hx = x + Math.cos(a) * s, hy = y + Math.sin(a) * s;
        if (v) r.line(px, py, hx, hy, 1.4, p.edge, 0.9);
        px = hx; py = hy;
      }
    }
    // A die.
    r.rect(cx - 55, cy - 55, 110, 110, p.ink, 1);
    for (const [dx, dy] of [[-28, -28], [28, 28], [0, 0], [28, -28], [-28, 28]]) r.circle(cx + dx, cy + dy, 9, p.bgBottom, 1);
  } else if (f.motif === 'looks') {
    const colours: RGB[] = [p.accent, p.warn, p.star, p.dim, [190, 120, 220], [110, 210, 160]];
    colours.forEach((c, i) => r.rect(600 + i * 88, 230 + (i % 2) * 40, 72, 150, c, 1));
  }

  // The words, on the left.
  let y = 70;
  for (const line of wrapLines(fold(f.title), 18, 3)) {
    drawText(r, 60, y, line, 6, p.ink, 1, 'bold', p.bgBottom);
    y += 7 * 6 + 14;
  }
  if (f.creator) { drawText(r, 60, y + 6, fold('by ' + f.creator), 3, p.dim); y += 40; }
  const line = fold(f.line);
  const scale = textWidth(line, 3) > 480 ? 2 : 3;
  for (const [i, l] of wrapLines(line, scale === 3 ? 26 : 40, 3).entries()) drawText(r, 60, COVER_H - 150 + i * 30, l, scale, p.dim);
  if (f.fan) drawText(r, 60, COVER_H - 60 - 21 - 30, fold('Unofficial fan work'), 2, p.warn);
  drawText(r, 60, COVER_H - 60 - 21, fold(f.label), 3, p.faint);
  return encodePng(COVER_W, COVER_H, r.data);
}
