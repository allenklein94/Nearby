const fs = require('fs');
const os = require('os');
const path = require('path');
const { acquireStagingLock } = require('./stagingLock');

const HELD = Symbol.for('nearby.stagingLock.held');
let file;
beforeEach(() => { file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stglock-')), 'lock'); delete process[HELD]; });
afterEach(() => { delete process[HELD]; try { fs.unlinkSync(file); } catch { /* none */ } });
const env = () => ({ NEARBY_STAGING_LOCK_FILE: file });

test('first job takes it; same process again is re-entrant', () => {
  expect(acquireStagingLock({ env: env() }).reentrant).toBe(false);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).pid).toBe(process.pid);
  expect(acquireStagingLock({ env: env() }).reentrant).toBe(true);
});

test('a second live process is refused with the holder named', () => {
  fs.writeFileSync(file, JSON.stringify({ pid: 424242, since: '2026-12-02T02:38:24Z', cmd: 'jest journeys' }));
  expect(() => acquireStagingLock({ env: env(), isAlive: () => true })).toThrow(/staging is busy: pid 424242 .*jest journeys/);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).pid).toBe(424242); // never taken over from a live holder
});

test('a lock left by a dead process is taken over', () => {
  fs.writeFileSync(file, JSON.stringify({ pid: 424242, since: 'x', cmd: 'old' }));
  expect(acquireStagingLock({ env: env(), isAlive: () => false }).reentrant).toBe(false);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).pid).toBe(process.pid);
});

test('both staging entry points take it; production never does', () => {
  const db = fs.readFileSync(path.join(__dirname, '../live-verify/lib/db.js'), 'utf8');
  expect(db).toMatch(/if \(ref !== 'enmosvippabmuqslzrox'\) require\('\.\.\/\.\.\/lib\/stagingLock'\)\.acquireStagingLock\(\)/);
  const ledger = fs.readFileSync(path.join(__dirname, '../migrations/ledger.js'), 'utf8');
  expect(ledger).toMatch(/fetchImpl === realFetch\) require\('\.\.\/lib\/stagingLock'\)\.acquireStagingLock/);
});

test('a reused pid (same number, different start time) counts as dead', () => {
  // a live pid (the parent) whose start time differs from the record = the recorded holder is gone
  fs.writeFileSync(file, JSON.stringify({ pid: process.ppid, started: 'not-the-parent', since: 'x', cmd: 'old' }));
  expect(acquireStagingLock({ env: env() }).reentrant).toBe(false);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).pid).toBe(process.pid);
});

test('the live parent with its real start time is still refused', () => {
  const started = fs.readFileSync(`/proc/${process.ppid}/stat`, 'utf8').split(') ').pop().split(' ')[19];
  fs.writeFileSync(file, JSON.stringify({ pid: process.ppid, started, since: 'x', cmd: 'parent' }));
  expect(() => acquireStagingLock({ env: env() })).toThrow(/staging is busy/);
});
