// B3 (owner, 2026-11-28): one Publish = at most one gathering. Rapid taps, a slow connection, a timeout + retry and a
// same-instant race, against a fake insert that behaves like 20270436 (trigger hint, then the unique-index backstop).
import { createSubmitLock, createWithCreationRequest, existingIdFromError, isCreationRequestRace, isMissingCreationRequestColumn } from './creationRequest';

const ID = '11111111-2222-4333-8444-555555555555';
const REQ = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function fakeDb({ columnExists = true } = {}) {
  const rows = [];
  let n = 0;
  return {
    rows,
    async insert(r) {
      await new Promise((res) => setTimeout(res, 5)); // a slow connection
      if ('creation_request_id' in r && !columnExists) {
        return { data: null, error: { code: 'PGRST204', message: "Could not find the 'creation_request_id' column of 'gatherings'" } };
      }
      const existing = r.creation_request_id && rows.find((x) => x.creation_request_id === r.creation_request_id);
      if (existing) return { data: null, error: { code: '23505', message: 'This gathering was already created.', hint: `creation_request_exists:${existing.id}` } };
      const row = { ...r, id: n++ === 0 ? ID : `${ID.slice(0, -1)}${n}` };
      rows.push(row);
      return { data: row, error: null };
    },
    async load(id) { return rows.find((x) => x.id === id); },
  };
}

describe('the synchronous Publish lock', () => {
  test('a second tap while the first submit runs does nothing; after release it works again', async () => {
    const lock = createSubmitLock();
    let runs = 0;
    async function submit() {
      if (!lock.tryAcquire()) return;
      try { runs++; await new Promise((r) => setTimeout(r, 10)); } finally { lock.release(); }
    }
    await Promise.all([submit(), submit(), submit()]); // three taps in one frame
    expect(runs).toBe(1);
    await submit();
    expect(runs).toBe(2);
  });

  test('released even when the submit throws', async () => {
    const lock = createSubmitLock();
    expect(lock.tryAcquire()).toBe(true);
    try { throw new Error('screening down'); } catch { /* the submit's finally */ } finally { lock.release(); }
    expect(lock.held).toBe(false);
  });
});

describe('createWithCreationRequest', () => {
  test('first send creates; a retry with the same id (after a timeout) returns that gathering, never a second', async () => {
    const db = fakeDb();
    const a = await createWithCreationRequest({ row: { title: 'Coffee' }, creationRequestId: REQ, insert: db.insert, load: db.load });
    const b = await createWithCreationRequest({ row: { title: 'Coffee' }, creationRequestId: REQ, insert: db.insert, load: db.load });
    expect(a.alreadyCreated).toBe(false);
    expect(b).toMatchObject({ id: a.id, alreadyCreated: true });
    expect(db.rows).toHaveLength(1);
  });

  test('a different id with the same title + time creates a second gathering (similar / recurring stay creatable)', async () => {
    const db = fakeDb();
    await createWithCreationRequest({ row: { title: 'Run' }, creationRequestId: REQ, insert: db.insert, load: db.load });
    await createWithCreationRequest({ row: { title: 'Run' }, creationRequestId: ID, insert: db.insert, load: db.load });
    expect(db.rows).toHaveLength(2);
  });

  test('the unique-index race (23505 on the constraint, no hint) retries once and returns the existing gathering', async () => {
    const db = fakeDb();
    await createWithCreationRequest({ row: { title: 'x' }, creationRequestId: REQ, insert: db.insert, load: db.load });
    let calls = 0;
    const insert = async (r) => (++calls === 1
      ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "gatherings_host_creation_request_key"' } }
      : db.insert(r));
    const out = await createWithCreationRequest({ row: { title: 'x' }, creationRequestId: REQ, insert, load: db.load });
    expect(calls).toBe(2);
    expect(out.alreadyCreated).toBe(true);
    expect(db.rows).toHaveLength(1);
  });

  test('before 20270436 is live the column is unknown: sent again without it (the lock still guards taps)', async () => {
    const db = fakeDb({ columnExists: false });
    const out = await createWithCreationRequest({ row: { title: 'x' }, creationRequestId: REQ, insert: db.insert, load: db.load });
    expect(out.alreadyCreated).toBe(false);
    expect(db.rows[0]).not.toHaveProperty('creation_request_id');
  });

  test('any other error is thrown unchanged (screening, limits, network)', async () => {
    const err = { code: 'P0001', message: 'limit', hint: 'rate_limited' };
    await expect(createWithCreationRequest({ row: {}, creationRequestId: REQ, insert: async () => ({ error: err }), load: async () => null }))
      .rejects.toBe(err);
  });

  test('error readers', () => {
    expect(existingIdFromError({ hint: `creation_request_exists:${ID}` })).toBe(ID);
    expect(existingIdFromError({ hint: 'creation_request_exists:not-a-uuid' })).toBeNull();
    expect(isCreationRequestRace({ code: '23505', message: 'x', details: 'Key (host_id, creation_request_id)', hint: null })).toBe(false);
    expect(isCreationRequestRace({ code: '23505', message: 'violates unique constraint "gatherings_host_creation_request_key"' })).toBe(true);
    expect(isMissingCreationRequestColumn({ code: '42703', message: 'column "creation_request_id" does not exist' })).toBe(true);
    expect(isMissingCreationRequestColumn({ code: '42703', message: 'column "vibe" does not exist' })).toBe(false);
  });
});

describe('wiring', () => {
  const fs = require('fs');
  const path = require('path');
  const screen = fs.readFileSync(path.join(__dirname, '..', 'screens', 'CreateGatheringScreen.js'), 'utf8');
  test('the lock is taken on the first line of submit(), before any await', () => {
    const body = screen.slice(screen.indexOf('async function submit() {'));
    const firstAwait = body.indexOf('await ');
    expect(body.indexOf('submitLock.tryAcquire()')).toBeGreaterThan(-1);
    expect(body.indexOf('submitLock.tryAcquire()')).toBeLessThan(firstAwait);
  });
  test('the id is kept with the draft and renewed only after a successful create', () => {
    expect(screen).toMatch(/creationRequestId,\n\s*\};\n\s*const gatheringDraft = useFormDraft/);
    expect(screen.indexOf('setCreationRequestId(randomUUID())')).toBeGreaterThan(screen.indexOf('gatheringDraft.clear();'));
  });
});

describe('B3 review: every creating flow without a server-side duplicate key takes the lock first', () => {
  const fs = require('fs');
  const path = require('path');
  const LOCKED = {
    'screens/AskBusinessScreen.js': 'handleSubmit', 'screens/BusinessPartnerApplyScreen.js': 'submit',
    'components/ChemistryEntryComposer.js': 'handleSubmit', 'components/GoodbyeEntryComposer.js': 'handleSubmit',
    'screens/RelationshipLegacyScreen.js': 'handleSubmit', 'components/PhotoLightbox.js': 'handleSend',
    'screens/CompleteProfileScreen.js': 'submit',
  };
  test.each(Object.entries(LOCKED))('%s %s', (f, fn) => {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    expect(src).toContain(`async function ${fn}() {\n    if (!${fn}Lock.tryAcquire()) return undefined;`);
    expect(src).toContain(`const ${fn}Lock = useSubmitLock();`);
  });
});
