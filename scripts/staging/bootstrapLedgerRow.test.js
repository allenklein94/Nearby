// Staging bootstrap writes a ledger row for the ledger migration itself and every later file, like production's deploy.js.
const { recordsLedgerRow, migrationList } = require('./bootstrap');

test('20270345 records its own row; earlier files never do (the table does not exist yet)', () => {
  expect(recordsLedgerRow('20270344')).toBe(false);
  expect(recordsLedgerRow('20270345')).toBe(true);
  expect(recordsLedgerRow('20270346')).toBe(true);
});

test('every listed file from 20270345 on gets a row, none before it', () => {
  const list = migrationList('20270347');
  const recorded = list.filter((m) => recordsLedgerRow(m.version)).map((m) => m.version);
  expect(recorded).toEqual(['20270345', '20270346', '20270347']);
});
