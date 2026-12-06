// Owner 2026-12-06: Business Home's empty state names exactly what its block shows (followers, redemptions, repeat customers); never views (item 77).
const bizHelp = require('./ui/bizHelp').default || require('./ui/bizHelp');
const { EMPTY_STATES } = require('../constants/emptyStates');

const LANGS = ['en', 'es', 'de', 'fr', 'pt', 'ht', 'zh', 'vi', 'tl', 'ru', 'ko'];
const VIEW_WORDS = /views?\b|vistas|Aufrufe|vues|Visualiza|\bVi,|浏览|Lượt xem|\bview\b|Просмотр|조회/i;

describe('business_stats empty state wording', () => {
  test('English source matches the owner wording', () => {
    expect(EMPTY_STATES.business_stats.body).toBe('See your followers, redemptions and repeat customers as your community grows on Nearby.');
  });
  test.each(LANGS)('%s never mentions views', (lang) => {
    const root = bizHelp[lang] || bizHelp.default?.[lang];
    const json = JSON.stringify(root);
    const m = json.match(/"business_stats":\{"title":"[^"]*","body":"([^"]*)"/);
    expect(m).not.toBeNull();
    expect(m[1]).not.toMatch(VIEW_WORDS);
    expect(m[1]).toMatch(/Nearby/);
  });
});
