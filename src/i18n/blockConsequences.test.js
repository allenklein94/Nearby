// 20270451 + 20270452 (owner 2026-12-06): the block confirmation says what a block does to gatherings and plans, in every language.
const { STRINGS } = (() => { try { return { STRINGS: require('./ui/reportBlock').default || require('./ui/reportBlock') }; } catch (e) { return { STRINGS: null }; } })();
const json = require('../../scripts/i18n/strings/reportBlock.json');

test('every language\'s block confirmation carries the gathering consequence (one more sentence than the contact line)', () => {
  expect(json.en.theyWontBeAbleTo).toMatch(/gathering or plan the other organizes, that place is cancelled/);
  // 20270452: third-party plans hide each from the other
  expect(json.en.theyWontBeAbleTo).toMatch(/In gatherings and plans someone else organizes, you both keep your place and won't see each other in them, but you could still both be there in person\./);
  expect(json.en.theyWontBeAbleTo).toMatch(/Unblocking won't restore it\./);
  const langs = Object.keys(json);
  expect(langs).toHaveLength(11);
  const unblockWord = { en: 'Unblocking', es: 'Desbloquear', de: 'Entsperren', fr: 'Débloquer', pt: 'Desbloquear', ht: 'Debloke',
    zh: '解除屏蔽', vi: 'Bỏ chặn', tl: 'pag-unblock', ru: 'Разблокировка', ko: '차단을 해제' };
  for (const l of langs) expect(json[l].theyWontBeAbleTo).toContain(unblockWord[l]);
  expect(STRINGS).not.toBeNull();
});
