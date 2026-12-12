// Account deletion and subscriptions (Round 6, owner 2026-12-12). Deleting the account (and its RevenueCat customer record,
// delete-account) never cancels an Apple or Google subscription: the store keeps charging until the person cancels there.
// ONE rule for when the deletion warning says so: an active Premium entitlement that will still renew (willRenew unknown
// counts as renewing: never assume it is cancelled). Already cancelled (willRenew false) or no subscription = no line.
// Unreadable (offline, web, RevenueCat not configured) = no line: the app can't know, and never claims a subscription exists.
export function subscriptionKeepsCharging(details) {
  if (!details || details.unavailable) return false;
  return details.active === true && details.willRenew !== false;
}

// What the person is told after delete-account answered. 'pending' = Nearby's own data is gone but the purchase record at
// the subscription provider isn't yet (recorded + retried by 20270465): never reported as fully done.
export function providerDeletionNotice(result) {
  return result?.providerDeletion === 'pending' ? 'pending' : null;
}
