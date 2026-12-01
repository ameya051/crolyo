"use client";

import { useEffect } from "react";
import posthog from "posthog-js";

// Rendered only after the server confirms there is no authenticated user.
// Sessions can end without a sign-out click (expiry, revocation), so the
// browser may still carry the previous user's identity.
export function PostHogReset() {
  useEffect(() => {
    // Skip anonymous visitors so we don't rotate their distinct ID on every visit.
    if (posthog.get_property("$user_state") === "identified") {
      posthog.reset();
    }
  }, []);

  return null;
}
