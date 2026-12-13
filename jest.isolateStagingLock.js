// Unit tests (*.test.js) never hold the REAL staging lock (found 2026-12-13: stagingSafety.test.js drives the staging
// runner with a stand-in fetch, and the runner takes the lock at its first query; a full `npx jest` then blocked every real
// staging job until it exited). Each unit test file gets its own throwaway lock file. Journeys (*.journey.js) and live
// tests keep the real lock on purpose: they may really talk to staging.
const os = require('os');
const path = require('path');

const testPath = expect.getState().testPath || '';
if (/\.test\.[jt]sx?$/.test(testPath)) {
  process.env.NEARBY_STAGING_LOCK_FILE = path.join(os.tmpdir(), `nearby-staging-unit-${process.pid}-${path.basename(testPath)}.lock`);
}
