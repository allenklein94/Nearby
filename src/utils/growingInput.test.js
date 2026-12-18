import fs from 'fs';
import path from 'path';
import { growHeight } from './growingInput';

// Owner 2026-12-18: the availability description was cut off (fixed 68 px box; the posted card never showed it). Reproduced in
// scripts/web-check/availability-description-headless.py (320/390/768/1440 px).
describe('growHeight', () => {
  test('grows with the content, padding added, between min and max', () => {
    expect(growHeight(40, { min: 70, max: 260 })).toBe(70);
    expect(growHeight(150, { min: 70, max: 260, padding: 24 })).toBe(174);
    expect(growHeight(900, { min: 70, max: 260 })).toBe(260);
  });
  test('unknown or broken heights fall back to min', () => {
    for (const v of [undefined, null, NaN, -5, 0, 'x']) expect(growHeight(v, { min: 70 })).toBe(70);
  });
});

describe('availability description wiring', () => {
  const src = fs.readFileSync(path.join(__dirname, '../screens/BusinessDashboardScreen.js'), 'utf8');
  test('the posting card shows the description', () => {
    expect(src).toMatch(/\{a\.description \? <Text style=\{styles\.postingDescription\}>\{a\.description\}<\/Text> : null\}/);
    expect(src).not.toMatch(/postingDescription[^\n]*numberOfLines/);
  });
  test('the Post Availability description box grows (not a fixed-height multiline box)', () => {
    const i = src.indexOf("availabilityDescriptionOptionalA11y");
    const block = src.slice(src.lastIndexOf('<', src.lastIndexOf('placeholder', i)) - 400, i);
    expect(block).toMatch(/<GrowingTextInput/);
  });
});
