// Every scheduled job has an explicit monitoring decision (owner 2026-12-13, 20270471; staging M5-7 found 53 of 69 jobs
// unwatched). A job scheduled in ANY migration must be registered with the watchdog (private.monitored_moderation_jobs, in
// 20270471 or a later migration), listed as deliberately unwatched (private.unmonitored_jobs) or retired below with the
// migration that unscheduled it. The database-side twin is the watchdog's "coverage:cron" incident.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '../../supabase/migrations');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

const RETIRED = {
  'send-anniversary-planning-nudges': '20261022_occasion_planning_nudges_generalized (folded into send-occasion-planning-nudges)',
  'send-first-mission-reminders': '20270329_retire_engagement_nudges (idea 186: no engagement nudges)',
  'send-momentum-reward-nudges': '20270329_retire_engagement_nudges (idea 186: no engagement nudges)',
};

function scheduled() {
  const names = new Set();
  for (const f of files) for (const m of read(f).matchAll(/cron\.schedule\(\s*'([a-z0-9-]+)'/g)) names.add(m[1]);
  return names;
}
function decided() {
  const monitored = new Set();
  const unmonitored = new Set();
  for (const f of files.filter((x) => x >= '20270471')) {
    const s = read(f);
    for (const block of s.matchAll(/insert into private\.monitored_moderation_jobs[^;]*;/g)) {
      for (const m of block[0].matchAll(/\(\s*'([a-z0-9-]+)',\s*interval/g)) monitored.add(m[1]);
    }
    for (const m of s.matchAll(/update private\.monitored_moderation_jobs set [^;]*where jobname = '([a-z0-9-]+)'/g)) monitored.add(m[1]);
    for (const block of s.matchAll(/insert into private\.unmonitored_jobs[^;]*;/g)) {
      for (const m of block[0].matchAll(/\(\s*'([a-z0-9-]+)',\s*'/g)) unmonitored.add(m[1]);
    }
  }
  return { monitored, unmonitored };
}

describe('watchdog coverage (20270471)', () => {
  const all = scheduled();
  const { monitored, unmonitored } = decided();

  test('finds the scheduled jobs (sanity: the pattern still matches the migrations)', () => {
    expect(all.size).toBeGreaterThanOrEqual(70);
    expect(all.has('delete-expired-disappearing-messages')).toBe(true);
  });

  test('every job ever scheduled is monitored, deliberately unwatched, or retired', () => {
    const missing = [...all].filter((n) => !monitored.has(n) && !unmonitored.has(n) && !RETIRED[n]);
    expect(missing).toEqual([]);
  });

  test('a retired job is really unscheduled by a migration and never monitored', () => {
    for (const n of Object.keys(RETIRED)) {
      const unscheduledBy = files.filter((f) => {
        const s = read(f);
        return s.includes(`unschedule('${n}')`) || (/cron\.unschedule\(jobid\)/.test(s) && s.includes(`'${n}'`));
      });
      expect(unscheduledBy.length).toBeGreaterThan(0);
      expect(monitored.has(n)).toBe(false);
    }
  });

  test('the privacy clean-up jobs check that their work is actually done', () => {
    const s = read('20270471_watchdog_full_coverage.sql');
    for (const n of ['delete-expired-disappearing-messages', 'delete-expired-stories', 'expire-live-tracking-sessions',
      'purge-stale-presence-reports', 'purge-expired-sightings', 'purge-friend-nearby', 'purge-expired-raw-ask-text',
      'purge-device-sightings', 'request-due-deletions']) {
      expect(s).toMatch(new RegExp(`\\('${n}', interval [^\\n]*, true\\)`));
      expect(s).toContain(`when '${n}' then`);
    }
  });
});
