// The owner approves migrations from this document, so it may never drift from the files deploy.js would run.
const fs = require('fs');
const { rows, problems, render, DOC } = require('./deployment-sequence');

test('every pending migration is in one stage, with a rollback file and post-deploy checks; the document matches the files', () => {
  const list = rows();
  expect(list.length).toBeGreaterThan(120);
  expect(problems(list)).toEqual([]);
  expect(fs.readFileSync(DOC, 'utf8')).toBe(render(list)); // stale? node scripts/catchup/deployment-sequence.js
});
