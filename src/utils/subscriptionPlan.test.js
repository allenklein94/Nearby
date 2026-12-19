// App Review 3.1.2: the subscription screen names price + period, says it renews, links Terms + Privacy, and never shows a developer message.
import fs from 'fs';
import path from 'path';
import { planPriceKey } from './subscriptionPlan';

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the period comes from the store; an unknown one shows the plain price', () => {
  expect(planPriceKey({ subscriptionPeriod: 'P1M' })).toBe('pricePerMonth');
  expect(planPriceKey({ subscriptionPeriod: 'P1Y' })).toBe('pricePerYear');
  expect(planPriceKey({ subscriptionPeriod: 'P1W' })).toBeNull();
  expect(planPriceKey({ subscriptionPeriod: null })).toBeNull();
  expect(planPriceKey(null)).toBeNull();
});
test('the screen carries what the stores require and no developer wording', () => {
  const s = read('screens/PaywallScreen.js');
  for (const x of ['openURL(TERMS_URL)', 'openURL(PRIVACY_URL)', 'renewsApple', 'priceOf(pkg)', 'restorePurchases', 'notAvailable']) expect(s).toContain(x);
  expect(`${s}${read('i18n/ui/paywallUi.js')}`).not.toMatch(/debug|RevenueCat \+|errorMessage/i);
});
