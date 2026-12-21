import type { PageServerLoad, Actions } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import * as entitlements from '$lib/server/entitlements';
import type { Db } from '$lib/server/database.types';
import type { CreatorState, CreatorRole } from '$lib/server/database.types';
import { loadGates } from '$lib/server/config';
import { loadSite } from '$lib/server/site';
import { linkClient } from '$lib/server/db';
import * as accounts from '$lib/server/accounts';
import * as audit from '$lib/server/audit';
import { isBadge } from '$lib/badges';
import { isStaff, isAdmin } from '$lib/server/auth';
import { setV4State } from '$lib/server/v4';

// One explorer: who they are, what they have shared and said, and everything the hub can do
// about it (D-28). Every action here is one the terms already promise and the audit log records.
export const load: PageServerLoad = async ({ platform, locals, params }) => {
  const env = platform?.env;
  if (!env) throw error(500, 'not configured');
  if (!isStaff(locals.viewer)) throw error(404, 'Not found');
  const sb = db(env);

  const { data: person } = await sb.from('creators').select('*').eq('handle', params.handle).maybeSingle();
  if (!person) throw error(404, 'Not found');

  const [{ data: maps }, { data: comments }, { data: badgeRows }, { data: v4 }] = await Promise.all([
    // `*`: state_note is 0022's, and naming it before that migration fails the read.
    sb.from('systems').select('*').eq('creator_id', person.id).order('updated_at', { ascending: false }),
    sb.from('comments').select('id, body, created_at, system_id, removed_at, removed_reason')
      .eq('creator_id', person.id).order('created_at', { ascending: false }).limit(50),
    sb.from('creator_badges').select('badge').eq('creator_id', person.id),
    // Their SSE4 items (SP16): every state, so a held or removed one is still visible here.
    sb.from('v4_items').select('id, slug, kind, title, pack_id, pack_version, state, hold_note, download_count, created_at')
      .eq('creator_id', person.id).order('created_at', { ascending: false }).limit(200)
  ]);

  const mapIds = (maps ?? []).map((m) => m.id);
  const commentMapIds = [...new Set((comments ?? []).map((c) => c.system_id))];
  const [{ data: about }, { data: reports }] = await Promise.all([
    commentMapIds.length
      ? sb.from('systems').select('id, slug, title').in('id', commentMapIds)
      : { data: [] as { id: string; slug: string; title: string }[] },
    mapIds.length
      ? sb.from('reports').select('id, reason, state, created_at, system_id').in('system_id', mapIds)
          .order('created_at', { ascending: false }).limit(20)
      : { data: [] as { id: string; reason: string; state: string; created_at: string; system_id: string | null }[] }
  ]);
  const aboutMap = new Map((about ?? []).map((s) => [s.id, { slug: s.slug, title: s.title }]));
  const titleOf = new Map((maps ?? []).map((m) => [m.id, m.title]));

  return {
    person: {
      id: person.id, handle: person.handle, display_name: person.display_name, role: person.role,
      state: person.state, state_note: person.state_note ?? null, account_tier: person.account_tier,
      created_at: person.created_at,
      // THE BOX HAS TO START WHERE THE DATABASE IS (D-82). This was missing, so the Trust checkbox
      // below always opened unticked - and pressing Save to add a note to a trusted explorer
      // quietly untrusted them. A form that shows a default instead of the truth rewrites the truth.
      trusted: person.trusted === true
    },
    self: person.id === locals.viewer.id,
    // Only the owner sees the two irreversible controls: the role, and deletion (D-39).
    owner: isAdmin(locals.viewer),
    badges: (badgeRows ?? []).map((b) => b.badge).filter(isBadge),
    maps: (maps ?? []).map((m) => ({
      id: m.id, slug: m.slug, title: m.title, kind: m.kind, state: m.state, state_note: m.state_note ?? null,
      stars: m.hearts_count, comments: m.comments_count ?? 0, downloads: m.download_count
    })),
    v4: v4 ?? [],
    comments: (comments ?? []).map((c) => ({
      id: c.id, body: c.body, created_at: c.created_at, removed_at: c.removed_at,
      removed_reason: c.removed_reason, map: aboutMap.get(c.system_id) ?? null
    })),
    reports: (reports ?? []).map((r) => ({
      id: r.id, reason: r.reason, state: r.state, created_at: r.created_at,
      map: r.system_id ? titleOf.get(r.system_id) ?? null : null
    }))
  };
};

type Ctx = { env: NonNullable<App.Platform['env']>; sb: Db; me: { id: string } };

/**
 * STAFF: a moderator or an admin. Every action reached through this is one that can be UNDONE -
 * suspend, ban, reinstate, remove comments, take a map down, put it back (D-39).
 */
async function staff(platform: App.Platform | undefined, locals: App.Locals): Promise<Ctx> {
  const env = platform?.env;
  if (!env || !isStaff(locals.viewer)) throw error(404, 'Not found');
  return { env, sb: db(env), me: locals.viewer };
}

/**
 * THE OWNER, for the two things that are not undoable: DELETING an account with its maps, and
 * granting or taking the moderator role. The owner said a moderator gets Explorers, and they do -
 * the whole page and every reversible action on it. Deletion is the exception because there is no
 * way back from it, and handing out the role is how the staff list itself is decided. Say the word
 * and either one moves.
 */
async function ownerOnly(platform: App.Platform | undefined, locals: App.Locals): Promise<Ctx> {
  const env = platform?.env;
  if (!env || !isAdmin(locals.viewer)) throw error(404, 'Not found');
  return { env, sb: db(env), me: locals.viewer };
}

async function personByHandle(sb: Db, handle: string) {
  // The state comes too: the pending actions (D-80) refuse on an account that is not waiting, and
  // a guard that cannot see the state is a guard that trusts the form instead.
  const { data } = await sb.from('creators').select('id, handle, role, state').eq('handle', handle).maybeSingle();
  if (!data) throw error(404, 'Not found');
  return data;
}

async function ownMap(sb: Db, id: string, creatorId: string) {
  const { data } = await sb.from('systems').select('id, creator_id').eq('id', id).eq('creator_id', creatorId).maybeSingle();
  if (!data) throw error(404, 'Not found');
  return data;
}

const noteOf = (form: FormData) => String(form.get('note') ?? '').trim().slice(0, 500) || null;
const ID = /^[0-9a-f-]{36}$/;

export const actions: Actions = {
  /**
   * TRUST, or stop trusting (D-78).
   *
   * A MODERATOR'S TO GIVE, unlike the staff role. The D-39 line is whether a thing can be UNDONE,
   * and this one can, completely: untrusting somebody takes effect on their next upload, and every
   * picture that went out on trust is still in the queue and still bannable with one click. That is
   * a different kind of decision from handing somebody the power to take maps down.
   *
   * Never on yourself, for the same reason as the rest of this page: a moderator who can widen
   * their own limits is a moderator with no limits.
   */
  trust: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    if (person.id === me.id) return fail(400, { message: 'Not yourself.' });

    const form = await request.formData();
    const trusted = form.get('trusted') === 'on';
    try {
      await accounts.setTrusted(sb, me.id, person.id, trusted, noteOf(form));
    } catch (e) {
      return fail(500, { message: (e as Error).message });
    }
    return {
      done: trusted
        ? 'Trusted. Their pictures go out on arrival and still appear in the review queue.'
        : 'No longer trusted. Their next upload waits for review like anybody else.'
    };
  },

  /**
   * PRIORITY, or not (D-119): the Pro tier granted or withdrawn by hand, as a 'manual' entitlement. THE OWNER'S to
   * give: it is the supporter tier money buys, so a moderator handing it out would be handing out the paid thing.
   * Unticking withdraws only the owner's own grant: a live Patreon pledge keeps them priority until it lapses
   * (entitlements.revokeFromSource never touches another source).
   */
  priority: async ({ request, platform, locals, params }) => {
    const { sb, me } = await ownerOnly(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const form = await request.formData();
    const on = form.get('priority') === 'on';
    try {
      if (on) await entitlements.grant(sb, { creatorId: person.id, source: 'manual', tier: 'pro', note: noteOf(form) ?? 'priority supporter', grantedBy: me.id });
      else await entitlements.revokeFromSource(sb, person.id, 'manual', undefined, me.id);
      const now = await entitlements.effectiveTier(sb, person.id);
      return {
        done: on
          ? 'Priority. They count as trusted, get the priority limits, and come first for Tars. Nobody else is told.'
          : now === 'pro'
            ? 'Your grant is withdrawn, but they are still priority through another source (a Patreon pledge, say) until it lapses.'
            : 'No longer priority.'
      };
    } catch (e) {
      return fail(500, { message: (e as Error).message });
    }
  },

  /**
   * A PENDING ACCOUNT, DEALT WITH (D-80). The owner: *"Users on 'pending - email not confirmed' I
   * need some additional controls. To make them active (sends a mail) to send a new pending e-mail
   * (need to offer the user that capability to send again in case junked)."*
   *
   * The user's own "send me another" already exists on their account page (D-67) - it was built
   * with the pending state, for exactly the junked-mail case. This is the other half: the admin
   * side, for when somebody writes in because the mail is not arriving at all.
   *
   * TWO DIFFERENT ACTS, and the difference is the whole reason they are separate buttons:
   *
   *   resend   ask Supabase to send the confirmation again. Nothing changes; they still confirm.
   *   confirm  DECIDE that the address is good, without them clicking anything.
   *
   * The second is a real decision, not a shortcut for the first. It says the hub is satisfied the
   * person owns that address on some other evidence - they replied from it, you know them - and it
   * is recorded as the admin's doing, because if the address turns out to be wrong the answer to
   * "who decided that" has to exist.
   */
  pending: async ({ request, platform, locals, params, url }) => {
    const { sb, me, env } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const what = String((await request.formData()).get('what') ?? '');

    if (person.state !== 'pending') {
      return fail(400, { message: 'That account is not waiting on a confirmation.' });
    }

    if (what === 'resend') {
      const { data: user } = await sb.auth.admin.getUserById(person.id);
      const to = user?.user?.email;
      if (!to) return fail(500, { message: 'No address on that account.' });
      const site = await loadSite(sb, url);
      const { error: e } = await linkClient(env).auth.resend({
        type: 'signup', email: to, options: { emailRedirectTo: site.url + '/login?joined=1' }
      });
      if (e) {
        return fail(429, {
          message: /rate|too many|seconds/i.test(e.message)
            ? 'Supabase sent one very recently. Give it a minute.'
            : 'That did not send: ' + e.message
        });
      }
      await audit.record(sb, me.id, 'creator.resend-confirm', 'creator:' + person.id);
      // The ADDRESS IS NOT ECHOED BACK. It is on the list for an admin who needs it; a confirmation
      // message that prints it is a message that prints it into somebody else's screenshot.
      return { done: 'Sent again. It goes to the address they signed up with.' };
    }

    if (what === 'confirm') {
      // Supabase's own record is updated too, or the two disagree about whether the address is
      // confirmed - and the next sign-in would read Supabase's answer, not the hub's.
      await sb.auth.admin.updateUserById(person.id, { email_confirm: true }).catch(() => undefined);
      const { error: e } = await sb.from('creators').update({ state: 'active' }).eq('id', person.id);
      if (e) return fail(500, { message: e.message });
      await audit.record(sb, me.id, 'creator.confirm', 'creator:' + person.id,
        'confirmed by an admin without the link being clicked');
      return { done: 'Active. They can share, star and comment now.' };
    }

    return fail(400, { message: 'Nothing to do.' });
  },

  /** Suspend, ban, reinstate - with the reason the person will read. */
  state: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    if (person.id === me.id) return fail(400, { message: 'Not yourself. Ask another admin, or sleep on it.' });
    const form = await request.formData();
    const state = String(form.get('state') ?? '');
    if (!['active', 'suspended', 'banned'].includes(state)) return fail(400, { message: 'bad state' });
    try { await accounts.setCreatorState(sb, me.id, person.id, state as CreatorState, noteOf(form)); }
    catch (e) { return fail(500, { message: (e as Error).message }); }
    return { done: state === 'active' ? 'Reinstated.' : 'Now ' + state + '.' };
  },

  removeComments: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    try {
      const n = await accounts.removeAllComments(sb, me.id, person.id, noteOf(await request.formData()));
      return { done: n + (n === 1 ? ' comment removed.' : ' comments removed.') };
    } catch (e) { return fail(500, { message: (e as Error).message }); }
  },

  removeComment: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const id = String((await request.formData()).get('id') ?? '');
    if (!ID.test(id)) return fail(400, { message: 'bad id' });
    const { error: e } = await sb.from('comments')
      .update({ removed_at: new Date().toISOString(), removed_by: me.id, removed_reason: 'admin' })
      .eq('id', id).eq('creator_id', person.id).is('removed_at', null);
    if (e) return fail(500, { message: e.message });
    await audit.record(sb, me.id, 'comment.remove', id, 'admin removal');
    return { done: 'Comment removed.' };
  },

  takedown: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const form = await request.formData();
    const id = String(form.get('id') ?? '');
    if (!ID.test(id)) return fail(400, { message: 'bad id' });
    const map = await ownMap(sb, id, person.id);
    try { await accounts.takeDownSystem(sb, await loadGates(sb), me.id, map, noteOf(form)); }
    catch (e) { return fail(500, { message: (e as Error).message }); }
    return { done: 'Map taken down.' };
  },

  restore: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const id = String((await request.formData()).get('id') ?? '');
    if (!ID.test(id)) return fail(400, { message: 'bad id' });
    const map = await ownMap(sb, id, person.id);
    try { await accounts.restoreSystem(sb, await loadGates(sb), me.id, map); }
    catch (e) { return fail(500, { message: (e as Error).message }); }
    return { done: 'Map restored and public.' };
  },

  /**
   * HOLD OR RESTORE ONE OF THEIR SSE4 ITEMS (SP16). Staff, and undoable, like a map's takedown.
   * Removing stays on the item's own page and is the owner's (D-98).
   */
  v4: async ({ request, platform, locals, params }) => {
    const { sb, me } = await staff(platform, locals);
    const person = await personByHandle(sb, params.handle);
    const form = await request.formData();
    const id = String(form.get('id') ?? '');
    const action = String(form.get('action') ?? '');
    const note = noteOf(form) ?? '';
    if (!ID.test(id)) return fail(400, { message: 'bad id' });
    if (action !== 'hold' && action !== 'restore') return fail(400, { message: 'Hold or restore?' });
    if (action === 'hold' && !note) return fail(400, { message: 'Say why: the reason goes in the log.' });
    const { data: item } = await sb.from('v4_items').select('id, slug, state').eq('id', id).eq('creator_id', person.id).maybeSingle();
    if (!item) throw error(404, 'Not found');
    try { await setV4State(sb, me.id, item, action, note); }
    catch (e) { return fail(500, { message: (e as Error).message }); }
    return { done: action === 'hold' ? 'Held. Not shown or served until restored.' : 'Restored and public.' };
  },

  /**
   * MAKE SOMEBODY STAFF, or stop them being staff. The owner's alone, and never on yourself: an
   * admin who could demote themselves can lock the place, and one who could promote themselves
   * makes the role meaningless.
   */
  role: async ({ request, platform, locals, params }) => {
    const { sb, me } = await ownerOnly(platform, locals);
    const person = await personByHandle(sb, params.handle);
    if (person.id === me.id) return fail(400, { message: 'Not yourself.' });
    const role = String((await request.formData()).get('role') ?? '') as CreatorRole;
    if (role !== 'user' && role !== 'moderator') {
      return fail(400, { message: 'A person is made a moderator or an ordinary Explorer here; an admin is made in the database.' });
    }
    if (person.role === 'admin') return fail(400, { message: 'That account is an admin. Change it in the database, deliberately.' });
    const { error: e } = await sb.from('creators').update({ role }).eq('id', person.id);
    if (e) return fail(500, { message: e.message });
    await audit.record(sb, me.id, 'creator.role', 'creator:' + person.id, undefined, { role });
    return { done: role === 'moderator' ? person.handle + ' is a moderator.' : person.handle + ' is an ordinary Explorer again.' };
  },

  /** The account, its maps, its sign-in. The handle typed back is the confirmation. */
  delete: async ({ request, platform, locals, params }) => {
    const { env, sb, me } = await ownerOnly(platform, locals);
    const person = await personByHandle(sb, params.handle);
    if (person.id === me.id) return fail(400, { message: 'Not yourself. Your own account page has that button.' });
    const form = await request.formData();
    if (String(form.get('confirm') ?? '') !== person.handle) return fail(400, { message: 'Type the handle exactly to confirm.' });
    const removeComments = String(form.get('comments') ?? '') === 'remove';
    let report: accounts.DeletionReport;
    try {
      report = await accounts.deleteCreator(env, sb, person, { removeComments, actorId: me.id, note: noteOf(form) ?? undefined });
    } catch (e) { return fail(500, { message: (e as Error).message }); }
    redirect(303, '/admin/explorers?deleted=' + encodeURIComponent(person.handle)
      + '&maps=' + report.maps + '&v4=' + report.v4 + '&freed=' + report.freed + '&signin=' + (report.signInDeleted ? 1 : 0)
      + '&id=' + person.id);
  }
};
