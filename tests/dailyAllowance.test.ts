// D-124: the daily upload allowance brakes strangers and trusted creators, never the hub's owner.
import { describe, expect, it } from 'vitest';
import { checkPreflight, dailyAllowanceApplies } from '../src/lib/server/gates';

const gates = { max_bundle_bytes: 1e9, new_account_cooldown_hours: 0, uploads_per_user_per_day: 1, trusted_uploads_per_user_per_day: 5 } as never;
// A database that says five uploads were made in the last day, and that the creator is trusted.
const sb = {
  from: (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: table === 'creators' ? { trusted: true, account_tier: 'free' } : null });
    q.then = (ok: (v: unknown) => unknown) => ok({ count: 5 });
    return q;
  }
} as never;
const viewer = (role: string) => ({ id: 'u1', handle: 'h', role, state: 'active' }) as never;

describe('the daily upload allowance', () => {
  it('applies to users and moderators, not to an admin', () => {
    expect(dailyAllowanceApplies({ role: 'user' })).toBe(true);
    expect(dailyAllowanceApplies({ role: 'moderator' })).toBe(true);
    expect(dailyAllowanceApplies({ role: 'admin' })).toBe(false);
  });
  it('refuses a trusted creator at the ceiling and lets the owner through', async () => {
    expect((await checkPreflight(sb, gates, viewer('user'), 10, false))?.code).toBe('daily-limit');
    expect(await checkPreflight(sb, gates, viewer('admin'), 10, false)).toBeNull();
  });
  it('still holds the owner to the size limit and a stopped account', async () => {
    expect((await checkPreflight(sb, { ...(gates as object), max_bundle_bytes: 5 } as never, viewer('admin'), 10, false))?.code).toBe('too-big');
    expect((await checkPreflight(sb, gates, { ...(viewer('admin') as object), state: 'suspended' } as never, 10, false))?.code).toBe('account');
  });
});
