// ONE SMALL ICON FOR EACH KIND OF THING A PACK CARRIES (D-126; Alex, 30 Dec 2026: "icons for types of pack").
// Keyed by the "what it is" badge ids (itemBadges.ts), which are worked out from the pack, never typed by its
// maker. One stroked path each in a 24-unit box, so an icon takes the colour of the words beside it.
import { ITEM_BADGES } from '$lib/itemBadges';

export const PACK_ICONS: Record<string, string> = {
  // A world with a ring.
  setting: 'M17 12a5 5 0 1 1-10 0a5 5 0 0 1 10 0M7.5 9.8C4 10.6 1.8 12.2 2.2 13.500c.5 1.7 5.3 1.9 10.7.4s9.3-4.1 8.9-5.800c-.3-1.2-2.7-1.6-5.9-1.2',
  // A rocket.
  constructs: 'M12 2.500c3 2.4 4 5.6 4 9.500l-1.5 5h-5L8 12c0-3.9 1-7.1 4-9.500M8 12.500l-3 3.500v4l4-3M16 12.500l3 3.500v4l-4-3M13.5 9a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0M12 19.500v2',
  // A nut.
  parts: 'M12 2.500l8.2 4.750v9.500L12 21.500l-8.2-4.750v-9.500zM15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0',
  // An atom.
  physics: 'M12 12h.01M21 12c0 2-4 3.5-9 3.500S3 14 3 12s4-3.5 9-3.500s9 1.5 9 3.500M16.5 19.800c-1.7 1-5-1.7-7.5-6s-3.2-8.6-1.5-9.600s5 1.7 7.5 6s3.2 8.6 1.5 9.600M7.5 19.800c-1.7-1-1-5.3 1.5-9.600s5.8-7 7.5-6s1 5.3-1.5 9.600s-5.8 7-7.5 6',
  // A painter's palette.
  looks: 'M12 3a9 9 0 1 0 0 18c1.7 0 2.3-1.2 1.7-2.500c-.7-1.6.2-3 2-3H18c1.8 0 3-1.3 3-3.500C21 7 17 3 12 3M7.5 12h.01M9.5 8h.01M14.5 8h.01',
  // A die.
  'game-system': 'M5 3.500h14a1.5 1.5 0 0 1 1.5 1.500v14a1.5 1.5 0 0 1-1.5 1.500H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.500M8 8h.01M16 16h.01M12 12h.01M16 8h.01M8 16h.01',
  // A folded map.
  campaign: 'M3 6l6-2.500l6 2.500l6-2.500v14.500l-6 2.500l-6-2.500l-6 2.500zM9 3.500v14.500M15 6v14.5'
};

export interface PackType { id: string; words: string; line: string }
/** The kinds an item is, in the badge table's order, that have an icon. */
export const typesOf = (badgeIds: string[]): PackType[] =>
  ITEM_BADGES.filter((b) => PACK_ICONS[b.id] && badgeIds.includes(b.id)).map(({ id, words, line }) => ({ id, words, line }));
