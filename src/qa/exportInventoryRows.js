// Guards that keep a private table out of every other migration read the migrations' text. 20270457 (personal data
// export, Round 6) must NAME every table that holds data about a person, one inventory row each: 'export' (the person's
// OWN rows, service-role only, to the person themselves) or 'exclude' (with a reason). Those rows are not a read by routing,
// ranking, businesses or other people, so the guards drop them before checking; anything else in that file still counts.
const INVENTORY_ROW = /^\s*\('(?:public|private)\.[a-z_0-9]+', '(?:export|exclude)',.*$/gm;

function withoutExportInventoryRows(sql) {
  return sql.replace(INVENTORY_ROW, '');
}

module.exports = { withoutExportInventoryRows };
