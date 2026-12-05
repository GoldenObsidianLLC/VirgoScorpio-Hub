'use strict';

// Subscription liveness is a synchronous delivery guard. Authorization checks may be async,
// but once a subscription is closed no queued or already-awakened event may be sent.
function isRealtimeSubscriptionActive(subscription) {
  try {
    return Boolean(subscription && typeof subscription.isActive === 'function' && subscription.isActive() === true);
  } catch {
    return false;
  }
}

module.exports = { isRealtimeSubscriptionActive };
