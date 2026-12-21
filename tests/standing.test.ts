// D-119: priority supporters (the Pro tier) are stage-2 trusted.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { standingFrom, allowanceFor, rank, ORDINARY } from '../src/lib/server/standing';
import { reportAllowance } from '../src/lib/server/feedback';
import { fileAllowance } from '../src/lib/server/debugUploads';
import { GATE_FALLBACKS } from '../src/lib/server/config';

const gates = { ...GATE_FALLBACKS };

describe('standing', () => {
  it('priority is the Pro tier, and counts as trusted', () => {
    expect(standingFrom(null)).toEqual(ORDINARY);
    expect(standingFrom({ trusted: true, account_tier: 'free' })).toEqual({ trusted: true, priority: false });
    expect(standingFrom({ trusted: false, account_tier: 'pro' })).toEqual({ trusted: true, priority: true });
    expect([rank(ORDINARY), rank({ trusted: true, priority: false }), rank({ trusted: true, priority: true })]).toEqual([0, 1, 2]);
  });
  it('each stage gets at least what the stage below gets, whatever the rows say', () => {
    const p = { trusted: true, priority: true };
    expect(allowanceFor(p, 3, 10, 20)).toBe(20);
    expect(allowanceFor(p, 3, 10, 1)).toBe(10);
    expect(allowanceFor({ trusted: true, priority: false }, 3, 1, 20)).toBe(3);
    expect(allowanceFor(ORDINARY, 3, 10, 20)).toBe(3);
  });
  it('reports 3 / 10 / 20 and files 3 / 10 / 20 a day; priority files share the trusted size', () => {
    const p = { trusted: true, priority: true };
    expect([reportAllowance(gates, false), reportAllowance(gates, true), reportAllowance(gates, p)]).toEqual([3, 10, 20]);
    expect(fileAllowance(gates, p)).toEqual({ perDay: 20, maxBytes: 100 * 1024 * 1024 });
    expect(fileAllowance(gates, { trusted: true, priority: false }).perDay).toBe(10);
    const sql = readFileSync('db/migrations/0056_priority_supporters.sql', 'utf8');
    for (const k of ['priority_reports_per_user_per_day', 'priority_debug_files_per_user_per_day']) {
      expect(sql).toContain(`'${k}'`);
      expect(k in GATE_FALLBACKS).toBe(true);
    }
  });
});
