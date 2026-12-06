// D7 (owner 2026-12-06): Dating and Friends use the ONE People header component, never two copies that can drift.
const fs = require('fs');
const path = require('path');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('People mode header', () => {
  test.each(['screens/DiscoveryScreen.js', 'screens/FriendDiscoveryScreen.js'])('%s renders PeopleModeHeader, no own copy', (rel) => {
    const s = read(rel);
    expect(s).toMatch(/import PeopleModeHeader, \{ PeopleHeaderIcon \} from '\.\.\/components\/PeopleModeHeader';/);
    expect(s).toMatch(/<PeopleModeHeader\b/);
    expect(s).not.toMatch(/styles\.headerRow|styles\.headerIconsRow|styles\.headerTitle|styles\.headerSubtitle/);
  });
  test('the title hides when embedded in Discover (Discover shows its own)', () => {
    expect(read('screens/DiscoveryScreen.js')).toMatch(/title=\{embedded \? null :/);
    expect(read('screens/FriendDiscoveryScreen.js')).toMatch(/title=\{embedded \? null :/);
  });
});
