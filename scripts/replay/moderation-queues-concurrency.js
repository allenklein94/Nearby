#!/usr/bin/env node
// Migrations 20270448 (group-plan chat screened after delivery) + 20270449 (guest invitation pages screened before public
// visibility) under real concurrency, on the LOCAL replay database only (NEARBY_LOCAL_DB_URL; refuses anything else).
// A journey is one transaction and cannot race; here separate sessions overlap, each holding its transaction open.
//   1. guest queue: four workers claim at once -> disjoint batches that together cover every queued text (no text screened
//      twice, none lost).
//   2. guest queue: two sessions record a verdict for the SAME claimed row at once -> one decision row; one session gets
//      the verdict, the other 'not_claimed'; a held ('review') verdict makes exactly ONE held item.
//   3. guest queue: a worker that stalled past 5 minutes loses its claim to a second worker; both then report: the text
//      is decided once (never twice), and a late failure from the stalled worker never re-opens a finished row.
//   4. guest queue outage: every claimed row failed -> back to pending with a later next_attempt_at, attempts counted,
//      nothing decided, nothing dropped; the next claim after recovery decides each exactly once.
//   5. plan chat: two sessions record 'high' for the same plan message at once -> hidden once, ONE chat_hidden item.
// Every row it creates is deleted afterwards.
//   NEARBY_LOCAL_DB_URL=postgres://... NEARBY_PG_MODULE=/path/to/pg node scripts/replay/moderation-queues-concurrency.js
const url = process.env.NEARBY_LOCAL_DB_URL;
if (!url || !/@(localhost|127\.|172\.|10\.|192\.168\.)/.test(url)) {
  console.error('NEARBY_LOCAL_DB_URL must point at the local replay database.');
  process.exit(2);
}
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const crypto = require('crypto');

const HOLD_MS = 250;
let failures = 0;
const check = (ok, msg) => { if (!ok) failures += 1; console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function connect() { const c = new Client({ connectionString: url }); await c.connect(); return c; }

// run fn(client) in its own transaction, holding it open HOLD_MS before commit
async function held(fn) {
  const c = await connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await sleep(HOLD_MS);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    return { error: e.message };
  } finally { await c.end(); }
}

(async () => {
  const admin = await connect();
  const ids = [];
  const person = async (label) => {
    const id = crypto.randomUUID();
    ids.push(id);
    await admin.query(`insert into auth.users (id, aud, role, email, created_at, phone, phone_confirmed_at)
      values ($1, 'authenticated', 'authenticated', $2, now() - interval '20 days', $3, now())`,
    [id, `${label}-${id.slice(0, 8)}@queues.concurrency.invalid`, `1558${String(ids.length).padStart(8, '0')}`]);
    await admin.query(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone)
      values ($1, $2, date '1994-05-01', now() - interval '20 days', now(), 'America/New_York')`, [id, `Queue ${label}`]);
    return id;
  };
  // park queue rows this script didn't create (the queues are shared by the whole database)
  await admin.query(`create temp table if not exists parked_guest as select id, next_attempt_at, status from private.guest_text_queue`);
  await admin.query(`update private.guest_text_queue set status = 'done' where id in (select id from parked_guest)`);
  const plans = [];
  try {
    await admin.query(`update private.ugc_language_calibration set status = 'calibrated', calibrated_at = now(), evidence = 'concurrency'
      where language in ('en', 'names') and status <> 'calibrated'`);
    const host = await person('host');
    for (let i = 0; i < 16; i += 1) {
      const r = await admin.query(`insert into occasion_group_plans (host_id, occasion_type, title, who_for_name, status)
        values ($1, 'birthday', $2, 'Sam', 'voting') returning id`, [host, `Race plan ${i}`]);
      plans.push(r.rows[0].id);
    }
    // the guest pages only queue plans with a guest link
    for (const p of plans) {
      await admin.query(`insert into occasion_group_plan_participants (group_plan_id, guest_name, status)
        values ($1, 'Lee', 'invited')`, [p]).catch(async (e) => {
        throw new Error(`guest participant insert failed: ${e.message}`);
      });
    }
    await admin.query('select private.queue_guest_texts()');
    const mine = async () => (await admin.query(`select id, status, attempts, next_attempt_at from private.guest_text_queue
      where target_id = any($1::uuid[]) order by id`, [plans])).rows;
    const queued = await mine();
    check(queued.length >= 16, `1. ${queued.length} guest texts queued for 16 plans`);

    // 1. four parallel claims
    console.log('1. four workers claim the guest queue at once');
    const batches = await Promise.all([0, 1, 2, 3].map(() => held((c) => c.query('select queue_id from public.claim_guest_text_batch(8)').then((r) => r.rows.map((x) => Number(x.queue_id))))));
    const all = batches.flat();
    check(batches.every((b) => Array.isArray(b)), 'no session errored');
    check(new Set(all).size === all.length, `batches are disjoint (${all.length} claimed, ${new Set(all).size} distinct)`);
    check(all.length === queued.length, `together they cover every queued text (${all.length}/${queued.length})`);

    // 2. two sessions record the same claimed row at once (one low, one 'ht' = held)
    console.log('2. two sessions record the same claimed row at once');
    const [qa, qb] = all;
    const rec = (q, risk, lang) => held((c) => c.query(`select public.record_guest_text_screening($1, $2, '{}', $3::text[], 'race', 'race') s`,
      [q, risk, [lang]]).then((r) => r.rows[0].s));
    const two = await Promise.all([rec(qa, 'low', 'en'), rec(qa, 'low', 'en')]);
    check(two.filter((x) => x === 'approved').length === 1 && two.filter((x) => x === 'not_claimed').length === 1, `one verdict, one not_claimed (${two})`);
    const heldTwo = await Promise.all([rec(qb, 'low', 'ht'), rec(qb, 'low', 'ht')]);
    check(heldTwo.filter((x) => x === 'review').length === 1, `held verdict recorded once (${heldTwo})`);
    const decided = async (q) => (await admin.query(`select count(*)::int n from private.guest_text_decisions d join private.guest_text_queue g
      on g.target_table = d.target_table and g.target_id = d.target_id and g.field = d.field and g.text_sha256 = d.text_sha256 where g.id = $1`, [q])).rows[0].n;
    check(await decided(qa) === 1 && await decided(qb) === 1, 'exactly one decision row each');
    const heldItems = (await admin.query(`select count(*)::int n from private.ugc_held_items h join private.guest_text_queue g on g.target_id = h.target_id and g.field = h.field
      where g.id = $1 and h.kind = 'guest_text' and h.status = 'pending'`, [qb])).rows[0].n;
    check(heldItems === 1, `one held item for the held text (${heldItems})`);

    // 3. stalled worker: claim backdated past 5 minutes, a second worker takes it, both report
    console.log('3. a stalled worker loses its claim; both report');
    const qc = all[2];
    await admin.query(`update private.guest_text_queue set claimed_at = now() - interval '6 minutes' where id = $1`, [qc]);
    const second = await held((c) => c.query('select queue_id from public.claim_guest_text_batch(50)').then((r) => r.rows.map((x) => Number(x.queue_id))));
    check(Array.isArray(second) && second.includes(qc), 'the stale claim is reclaimed');
    const late = await Promise.all([rec(qc, 'low', 'en'), rec(qc, 'low', 'en')]);
    check(late.filter((x) => x === 'approved').length === 1, `decided once (${late})`);
    await admin.query(`select public.fail_guest_text_screening($1, 'late failure from the stalled worker')`, [qc]);
    const afterLate = (await admin.query('select status from private.guest_text_queue where id = $1', [qc])).rows[0].status;
    check(afterLate === 'done', `a late failure never re-opens a finished row (${afterLate})`);
    check(await decided(qc) === 1, 'one decision row');

    // 4. outage: every remaining claimed row fails at once, then recovery
    console.log('4. outage then recovery');
    const rest = (await admin.query(`select id from private.guest_text_queue where target_id = any($1::uuid[]) and status = 'claimed'`, [plans])).rows.map((r) => Number(r.id));
    await Promise.all(rest.map((q) => held((c) => c.query(`select public.fail_guest_text_screening($1, 'anthropic 529 overloaded')`, [q]))));
    const failed = (await admin.query(`select count(*) filter (where status = 'pending' and attempts >= 1 and next_attempt_at > now())::int p,
      count(*)::int n from private.guest_text_queue where id = any($1::bigint[])`, [rest])).rows[0];
    check(failed.p === rest.length, `every failed row back to pending, retried later, attempt counted (${failed.p}/${rest.length})`);
    const nothing = (await admin.query(`select count(*)::int n from private.guest_text_decisions d where d.target_id = any($1::uuid[])`, [plans])).rows[0].n;
    check(nothing === 3, `nothing decided during the outage beyond sections 2-3 (${nothing} = 3)`);
    const noClaim = await held((c) => c.query('select queue_id from public.claim_guest_text_batch(50)').then((r) => r.rows.length));
    check(noClaim === 0, 'not due yet = not claimed again at once (no hot retry loop)');
    await admin.query(`update private.guest_text_queue set next_attempt_at = now() where id = any($1::bigint[])`, [rest]);
    const rec2 = await Promise.all([0, 1].map(() => held(async (c) => {
      const r = await c.query('select queue_id from public.claim_guest_text_batch(50)');
      const out = [];
      for (const row of r.rows) out.push((await c.query(`select public.record_guest_text_screening($1, 'low', '{}', array['en'], 'race', 'race') s`, [row.queue_id])).rows[0].s);
      return out;
    })));
    const approvedAfter = rec2.flat().filter((x) => x === 'approved').length;
    check(approvedAfter === rest.length, `after recovery every text decided exactly once (${approvedAfter}/${rest.length})`);
    const left = (await admin.query(`select count(*)::int n from private.guest_text_queue where target_id = any($1::uuid[]) and status <> 'done'`, [plans])).rows[0].n;
    check(left === 0, `nothing left in the queue (${left})`);

    // 5. plan chat: same plan message recorded 'high' by two sessions
    console.log('5. plan chat: one message, two parallel high verdicts');
    const pr = await admin.query(`insert into plans (plan_type, created_by, title, status, scheduled_at) values ('experience', $1, 'Race night', 'draft', now() + interval '3 days') returning id`, [host]);
    const planId = pr.rows[0].id;
    // sent as the signed-in host (a superuser insert is a server write, which is never queued)
    await admin.query('begin');
    await admin.query(`select set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`, [host]);
    await admin.query('set local role authenticated');
    const msg = await admin.query(`insert into plan_messages (plan_id, sender_id, body) values ($1, $2, 'race message') returning id`, [planId, host]);
    await admin.query('commit');
    const msgId = msg.rows[0].id;
    const qrow = (await admin.query(`select id from private.ugc_chat_queue where target_table = 'plan_messages' and message_id = $1`, [msgId])).rows[0];
    check(!!qrow, 'the plan message was queued after delivery');
    await admin.query(`update private.ugc_chat_queue set status = 'claimed', claimed_at = now() where id = $1`, [qrow.id]);
    const hv = await Promise.all([0, 1].map(() => held((c) => c.query(`select public.record_ugc_chat_screening($1, 'high', array['harassment'], array['en'], 'race', 'race') s`, [qrow.id]).then((r) => r.rows[0].s))));
    check(hv.filter((x) => x === 'hidden').length === 1 && hv.filter((x) => x === 'not_claimed').length === 1, `hidden once (${hv})`);
    const hiddenItems = (await admin.query(`select count(*)::int n from private.ugc_held_items where target_table = 'plan_messages' and target_id = $1 and kind = 'chat_hidden'`, [msgId])).rows[0].n;
    check(hiddenItems === 1, `one chat_hidden item (${hiddenItems})`);
    const state = (await admin.query('select moderation_state from plan_messages where id = $1', [msgId])).rows[0].moderation_state;
    check(state === 'hidden', `message hidden (${state})`);
    await admin.query('delete from private.ugc_held_items where target_id = $1', [msgId]);
    await admin.query('delete from private.ugc_chat_queue where message_id = $1', [msgId]);
    await admin.query('delete from plans where id = $1', [planId]);
  } catch (e) {
    check(false, `script error: ${e.message}`);
  } finally {
    await admin.query(`delete from private.ugc_held_items where target_id = any($1::uuid[])`, [plans]).catch(() => {});
    await admin.query(`delete from private.guest_text_decisions where target_id = any($1::uuid[])`, [plans]).catch(() => {});
    await admin.query(`delete from private.guest_text_queue where target_id = any($1::uuid[])`, [plans]).catch(() => {});
    await admin.query(`delete from occasion_group_plans where id = any($1::uuid[])`, [plans]).catch(() => {});
    await admin.query(`delete from private.ugc_screenings where user_id = any($1::uuid[])`, [ids]).catch(() => {});
    await admin.query(`delete from profiles where id = any($1::uuid[])`, [ids]).catch(() => {});
    await admin.query(`delete from auth.users where id = any($1::uuid[])`, [ids]).catch(() => {});
    await admin.query(`update private.guest_text_queue g set status = p.status, next_attempt_at = p.next_attempt_at from parked_guest p where g.id = p.id`).catch(() => {});
    await admin.end();
  }
  console.log(failures ? `${failures} FAILED` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
