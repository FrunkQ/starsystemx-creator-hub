// AN EXPLORER'S STANDING: ordinary, trusted, or priority (D-119).
//
// Alex, 21 Dec 2026: "we probbaly need to add the concept of a priority user to exploreres - if i get a petron and the
// sign up they can get that a a stage 2 trusted".
//
// PRIORITY IS THE PRO TIER. Explorers already has one paid-supporter tier, Pro (creators.account_tier, kept in step
// with the entitlements table by trigger, 0005): a verified Patreon pledge grants it (integrations/patreon.ts, off
// until Alex switches Patreon on), and the owner can grant it by hand (a 'manual' entitlement, the Priority box on
// the explorer's admin page). A second flag beside it would be two answers to one question, so priority reads Pro.
//
// STAGE 2 TRUSTED: a priority explorer has everything trust gives (pictures approved on arrival and still in the
// review queue, the roomier upload allowance, fast-tracked files), plus the priority limits (config rows, 0056), and
// comes first in Tars's queue, ahead of trusted explorers.
//
// THE THREE LIMITS ALEX AGREED (16 Dec 2026, the feedback design's "Supporter priority"): seriousness beats tier (Tars
// still triages by how bad a problem is; standing only breaks ties and orders the queue), no fix is promised for money,
// and supporter status is private: never shown on a public page or said on GitHub.
import type { Db } from './database.types';

export interface Standing {
  /** Trusted by a moderator's tick, or because they are priority (stage 2 includes stage 1). */
  trusted: boolean;
  /** A supporter: the Pro tier, from Patreon or granted by the owner. */
  priority: boolean;
}

export const ORDINARY: Standing = { trusted: false, priority: false };

/** Standing from a creators row (or the part of one a query selected). */
export function standingFrom(row: { trusted?: boolean | null; account_tier?: string | null } | null | undefined): Standing {
  const priority = row?.account_tier === 'pro';
  return { trusted: priority || row?.trusted === true, priority };
}

/** One explorer's standing, read from their row. */
export async function standingOf(sb: Db, creatorId: string): Promise<Standing> {
  const { data } = await sb.from('creators').select('trusted, account_tier').eq('id', creatorId).maybeSingle();
  return standingFrom(data as { trusted?: boolean; account_tier?: string } | null);
}

/** The allowance for a standing: each stage gets at least what the one below it gets, so a mis-set row never demotes. */
export function allowanceFor(s: Standing, ordinary: number, trusted: number, priority: number): number {
  const t = Math.max(ordinary, trusted);
  return s.priority ? Math.max(t, priority) : s.trusted ? t : ordinary;
}

/** Sort key: priority first, then trusted, then everyone else. */
export const rank = (s: Standing) => (s.priority ? 2 : s.trusted ? 1 : 0);
