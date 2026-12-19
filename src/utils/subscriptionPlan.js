// The store's own billing period ("P1M", "P1Y") -> the price line that names it. Unknown period = the plain price, never a guess.
export function planPriceKey(product) {
  return { P1M: 'pricePerMonth', P1Y: 'pricePerYear', P12M: 'pricePerYear' }[product?.subscriptionPeriod] ?? null;
}
