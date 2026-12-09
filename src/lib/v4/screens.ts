// SCREEN FILTERS AND PICTURE LOOKS (D-113, Alex 9 Dec 2026: one picture system; real, vector and
// diagram looks; a green or amber screen on any image to make it "in universe"). PURE.
//
// The store's card palettes (cover/generate.ts PALETTE: night, amber, mono, green) are the one table.
// The card is DRAWN in its screen's palette. A photo is never rewritten: its screen is applied when
// the page is drawn, by an SVG colour matrix that puts the picture's luminance on the phosphor ramp
// (colour = tint x (PHOTO_FLOOR + (1 - PHOTO_FLOOR) L)). The card's `tinted` lifts black to 0.3 because
// it colours elements over a dark background it draws itself; on a photo that turned space murky
// green (seen 9 Dec), so a photo's black stays near black. So the stored bytes,
// their hash and their review never change, and the maker can change the screen at any time.

export const SCREENS = ['night', 'amber', 'mono', 'green'] as const;
export type Screen = (typeof SCREENS)[number];
export const SCREEN_WORDS: Record<Screen, string> = { night: 'As taken', amber: 'Amber screen', mono: 'Mono screen', green: 'Green screen' };

export const LOOKS = ['real', 'vector'] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_WORDS: Record<Look | 'diagram', string> = { real: 'Real', vector: 'Vector', diagram: 'Diagram' };

/** The phosphor each screen puts a photo on. 'night' is the picture as taken. */
export const SCREEN_TINT: Record<Exclude<Screen, 'night'>, [number, number, number]> = {
  green: [120, 255, 140], // the card's green tint (generate.ts PALETTE.green.tint)
  amber: [255, 186, 92],
  mono: [236, 236, 240]
};

export const cleanScreen = (v: unknown): Screen | null => (SCREENS as readonly string[]).includes(v as string) ? (v as Screen) : null;
export const cleanLook = (v: unknown): Look | null => (LOOKS as readonly string[]).includes(v as string) ? (v as Look) : null;

export const PHOTO_FLOOR = 0.04;

/** The feColorMatrix values for a screen: luminance (Rec. 709) on the tint, black lifted by PHOTO_FLOOR. */
export function screenMatrix(s: Exclude<Screen, 'night'>): string {
  const [r, g, b] = SCREEN_TINT[s].map((c) => c / 255);
  const row = (t: number) => [0.2126, 0.7152, 0.0722].map((w) => +((1 - PHOTO_FLOOR) * w * t).toFixed(5)).join(' ') + ` 0 ${+(PHOTO_FLOOR * t).toFixed(5)}`;
  return `${row(r)} ${row(g)} ${row(b)} 0 0 0 1 0`;
}

/** The CSS filter for a picture's screen, or '' for none. Pairs with <ScreenFilters/> in the layout. */
export const screenStyle = (s: string | null | undefined): string =>
  s && s !== 'night' && s in SCREEN_TINT ? `filter: url(#screen-${s})` : '';
