// F5 follow-up (staging browser sweep 2026-12-05): the website's html/body take the theme background, so a dark page never
// shows white past its edge (Safari rubber-band) and the browser's own controls follow the appearance.
const fs = require('fs');
const path = require('path');

test('App.web.js paints html + body with the theme background and color-scheme', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../App.web.js'), 'utf8');
  expect(src).toMatch(/document\.documentElement, document\.body/);
  expect(src).toMatch(/style\.backgroundColor = colors\.background/);
  expect(src).toMatch(/style\.colorScheme = isDark \? 'dark' : 'light'/);
});
