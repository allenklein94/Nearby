// B1 (owner, 2026-11-28; 20270437): only Business Mode's own "Host a Gathering" / "Create a Community" name the business.
// Every other entry into Create is personal; fromBusiness (a plan AT a business) never makes it the business's.
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('Business Mode passes the business it shows, as hostAsBusiness, to both create flows', () => {
  const dash = read('screens/BusinessDashboardScreen.js');
  expect(dash).toMatch(/navigate\('CreateGathering', \{ hostAsBusiness: \{ id: selectedPartner\?\.id, name: selectedPartner\?\.name \} \}\)/);
  expect(dash).toMatch(/navigate\('CreateCommunity', \{ hostAsBusiness: \{ id: selectedPartner\?\.id, name: selectedPartner\?\.name \} \}\)/);
});

test('no other screen opens Create with hostAsBusiness', () => {
  const dir = path.join(__dirname);
  const offenders = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && f !== 'BusinessDashboardScreen.js')
    .filter((f) => /hostAsBusiness/.test(fs.readFileSync(path.join(dir, f), 'utf8')) && !/^Create(Gathering|Community)Screen\.js$/.test(f));
  expect(offenders).toEqual([]);
});

test('Create sends hosting_partner_id only from hostAsBusiness, never from fromBusiness or the managed business', () => {
  const create = read('screens/CreateGatheringScreen.js');
  expect(create).toMatch(/hostingPartnerId: hostAsBusiness\?\.id \?\? null/);
  expect(create).not.toMatch(/hostingPartnerId: [^\n]*fromBusiness/);
  const community = read('screens/CreateCommunityScreen.js');
  expect(community).not.toMatch(/getMyManagedPartner/);
  expect(community).toMatch(/hostingPartnerId: managedPartner\?\.id \?\? null/);
  expect(community).toMatch(/route\?\.params\?\.hostAsBusiness/);
});

test('the services send the column only when given', () => {
  expect(read('services/gatherings.js')).toMatch(/\.\.\.\(hostingPartnerId \? \{ hosting_partner_id: hostingPartnerId \} : \{\}\)/);
  expect(read('services/communities.js')).toMatch(/\.\.\.\(hostingPartnerId \? \{ hosting_partner_id: hostingPartnerId \} : \{\}\)/);
});
