// FRONT COVERS ON THE SHELVES (D-125). A card is a picture with the name on it, one line, and who made it;
// the longer words are on the listing's own page. PURE.
//
// WHICH COVER, in order: the picture its maker chose, then the store's own cover for an official pack
// (COVERS below), then a drawing. The store's generated card (D-111) is never used here: it prints the
// title itself, so the name would show twice. It is still what a shared link shows when there is no picture.
//
// COVERS holds the official packs only. They are our own SSE4 pictures; nothing in it changes a pack or a
// listing, and a picture chosen on the listing's page always wins.

import { BUILT_IN_PACKS } from './builtInPacks';

export type CoverArt = 'orbits' | 'blueprint' | 'quote';
export interface ShelfCover { title: string; line: string; image?: string; art?: CoverArt }

export const COVERS: Readonly<Record<string, ShelfCover>> = {
  'sse.sol-today': { title: 'History of spaceflight', line: 'Every launch, station and landing since Sputnik, flying on its real date.', image: '/covers/sol-today.jpg' },
  'sse.space-centres': { title: 'Space centres', line: 'The real launch sites, each building standing from the day it was built.', image: '/covers/space-centres.jpg' },
  'sse.spaceflight-parts': { title: 'Spaceflight history: parts and craft', line: 'Every real rocket and spacecraft since 1957, ready to open and take apart.', image: '/covers/spaceflight-parts.jpg' },
  'fan.for-all-mankind': { title: 'For All Mankind', line: 'The space race that never stopped, on any day from 1969 to 2012.', image: '/covers/for-all-mankind.jpg' },
  'fan.for-all-mankind-parts': { title: 'For All Mankind: parts and craft', line: 'The show’s ships, stations and bases to open, change and fly.', image: '/covers/for-all-mankind-parts.jpg' },
  'fan.hail-mary': { title: 'Project Hail Mary', line: 'Two real stars, the book’s worlds, both ships and the story in postcards.', image: '/covers/hail-mary.jpg' },
  'fan.expanse-sol': { title: 'The Expanse: Sol, 2351', line: 'The Solar System just after Eros falls into Venus, with 112 named ships.', art: 'orbits' },
  'fan.another-bug-hunt': { title: 'Another Bug Hunt', line: 'A storm-soaked jungle world and a colony that has stopped answering.', image: '/covers/another-bug-hunt.jpg' },
  'fan.mothership-ships': { title: 'Mothership: ships', line: 'Nine ships, six small craft and an armoured carrier, compatible with physics.', image: '/covers/mothership-ships.jpg' },
  'sse.longburn-fleet': { title: 'Longburn fleet', line: 'Twelve original torch ships from three builders.', image: '/covers/longburn-fleet.jpg' },
  'fan.starship-to-mars': { title: 'Starship to Mars', line: 'The published plan for Mars, flown launch by launch to a crew home in 2033.', image: '/covers/starship-to-mars.jpg' },
  'fan.starship-to-mars-craft': { title: 'Starship to Mars: craft', line: 'Tankers, landers, a depot and a Mars base that makes its own fuel.', image: '/covers/starship-to-mars-craft.jpg' },
  'sse.starship-parts': { title: 'Starship parts', line: 'Drives, radiators, reactors and hulls for working ships of the fusion age.', image: '/covers/starship-parts.jpg' },
  'sse.paper-spacecraft': { title: 'Paper spacecraft', line: 'Ships that were designed in detail and never built, from Orion to Discovery II.', art: 'blueprint' },
  'fan.blakes-7': { title: 'Blake’s 7: the Liberator', line: 'The Liberator, built from Shipyard parts, with her star drive.', image: '/covers/blakes-7.jpg' },
  'fan.ships-with-faces': { title: 'Ships with faces', line: 'Eyes on your ships, and faces that follow what is really happening to them.', image: '/covers/ships-with-faces.jpg' },
  'fan.space-quotes': { title: 'Space quotes', line: 'Fifty-one lines from films, songs, games and books for your held screens.', art: 'quote' },
};

const own = (id: string | null | undefined): ShelfCover | null => (id && Object.hasOwn(COVERS, id) ? COVERS[id] : null);

/** The first sentence of a description, cut between words when it runs past a card's two lines. */
export function firstLine(text: string | null | undefined, max = 110): string {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  const first = /^.*?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;
  if (first.length <= max) return first;
  return first.slice(0, max + 1).replace(/\s+\S*$/, '').replace(/[,;:]$/, '') + '…';
}

/** The longest description a listing keeps. */
export const SUMMARY_MAX = 1000;
/** What it was before 0.90.0: it cut several official packs mid-word. */
const OLD_CUT = 400;

/** A description that was cut mid-sentence when it was stored, ended at its last whole sentence. */
export function wholeSentences(text: string | null | undefined): string {
  const s = (text ?? '').trim();
  if (s.length < OLD_CUT - 2 || s.length > OLD_CUT || /[.!?)"']$/.test(s)) return s;
  return /^[\s\S]*[.!?](?=\s)/.exec(s)?.[0] ?? s.replace(/\s+\S*$/, '') + '…';
}

export interface FrontInput {
  kind: string; title: string; summary?: string | null; pack_id?: string | null; pack_kinds?: string[] | null;
  provides?: Record<string, number> | null; requires?: unknown[] | null; fan_setting?: string | null; creator?: string | null;
}
export interface Front { title: string; line: string; image: string | null; art: CoverArt; foot: string }

/** A card's front. `chosen` is the picture the maker picked as the cover, never the store's own card. */
export function frontOf(it: FrontInput, chosen: string | null): Front {
  const c = it.kind === 'pack' ? own(it.pack_id) : null;
  const unofficial = !!it.fan_setting || !!it.pack_id?.startsWith('fan.');
  const needs = (it.requires ?? []).filter((r) => {
    const id = typeof r === 'string' ? r : (r as { id?: unknown } | null)?.id;
    return typeof id !== 'string' || !BUILT_IN_PACKS.has(id);
  }).length;
  const foot = [
    unofficial ? 'Unofficial fan pack' : it.kind === 'campaign' ? 'Campaign' : '',
    it.creator ? `by ${it.creator}` : '',
  ].filter(Boolean).join(' ') + (needs ? `, needs ${needs} other ${needs === 1 ? 'pack' : 'packs'}` : '');
  const p = it.provides ?? {};
  return {
    title: c?.title ?? (it.title.replace(/\s*\((an )?unofficial( fan pack)?\)\s*$/i, '') || it.title),
    line: c?.line ?? firstLine(it.summary),
    image: chosen ?? c?.image ?? null,
    art: c?.art ?? (it.kind === 'pack' && (p.designs || p.palettes || p.engines) ? 'blueprint' : 'orbits'),
    foot: foot.charAt(0).toUpperCase() + foot.slice(1)
  };
}

/** The store's own cover picture for an official pack, for its listing page. */
export const officialCover = (packId: string | null | undefined): string | null => own(packId)?.image ?? null;
