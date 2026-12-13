// One job at a time on staging (owner, 2026-12-02). The staging instance is a memory-bound Free-plan server: on 2026-12-02 it
// stopped answering after a full journey run overlapped a large catalog query. Every script that sends SQL to a NON-production
// project through the Management API (live-verify/lib/db.js runSqlOnRef, ledger.js stagingRunner) takes this lock at its first
// query and keeps it until the process exits; a second process gets a clear refusal naming the holder instead of a competing
// query. Same process = re-entrant (a Jest run holds it across all its test files). A lock left by a dead process is taken over.
// Under Jest the file can outlive the run (Jest's sandboxed process never fires 'exit'); the next job takes it over because
// the holder is dead, checked by pid AND start time.
// Scope: this machine (all staging jobs run from this codespace). Lock file: NEARBY_STAGING_LOCK_FILE or <tmpdir>/nearby-staging.lock.
const fs = require('fs');
const os = require('os');
const path = require('path');

const HELD = Symbol.for('nearby.stagingLock.held');

function lockFile(env = process.env) {
  // The lock's place is a machine setting: a caller passing a target-only env object (the staging runner) still honours it.
  return env.NEARBY_STAGING_LOCK_FILE || process.env.NEARBY_STAGING_LOCK_FILE || path.join(os.tmpdir(), 'nearby-staging.lock');
}

// A process's start time (Linux /proc, clock ticks since boot): a pid reused by another process after the holder died has a
// different one, so a stale lock is never mistaken for a live job. Null where /proc is unavailable (then the pid alone decides).
function startTime(pid) {
  try { return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ')[19] || null; } catch { return null; }
}

function alive(pid, started) {
  try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  const now = startTime(pid);
  return !(started && now && now !== started);
}

function acquireStagingLock({ env = process.env, pid = process.pid, argv = process.argv, isAlive = alive } = {}) {
  const file = lockFile(env);
  if (process[HELD] === file) return { file, reentrant: true };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify({ pid, started: startTime(pid), since: new Date().toISOString(), cmd: argv.slice(1, 4).join(' ') }));
      fs.closeSync(fd);
      process[HELD] = file;
      process.once('exit', () => { try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === pid) fs.unlinkSync(file); } catch { /* gone */ } });
      return { file, reentrant: false };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let holder = null;
      try { holder = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* being written or unreadable */ }
      if (holder && holder.pid === pid) { process[HELD] = file; return { file, reentrant: true }; }
      if (holder && !isAlive(holder.pid, holder.started)) { try { fs.unlinkSync(file); } catch { /* raced */ } continue; }
      const who = holder ? `pid ${holder.pid} since ${holder.since} (${holder.cmd})` : 'another process';
      throw new Error(`staging is busy: ${who} holds ${file}. One job at a time on staging (owner, 2026-12-02); wait for it to finish.`);
    }
  }
  throw new Error(`could not take the staging lock ${file}`);
}

module.exports = { acquireStagingLock, lockFile };
