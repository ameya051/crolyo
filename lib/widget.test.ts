import { describe, expect, it } from "vitest";

import { getRequestOrigin } from "./widget";

const URL_UNDER_TEST = "https://crolyo.ameyashr.in/api/widget/messages";

function originFor(headers: Record<string, string>) {
  return getRequestOrigin(new Request(URL_UNDER_TEST, { headers }));
}

describe("getRequestOrigin", () => {
  it("uses the Origin header when present", () => {
    expect(originFor({ origin: "https://example.com", "sec-fetch-site": "cross-site" })).toBe("https://example.com");
  });

  it("falls back to the request's own origin for same-origin GETs", () => {
    expect(originFor({ "sec-fetch-site": "same-origin" })).toBe("https://crolyo.ameyashr.in");
  });

  it("returns null when there is no Origin and the request is not same-origin", () => {
    expect(originFor({})).toBeNull();
    expect(originFor({ "sec-fetch-site": "cross-site" })).toBeNull();
    expect(originFor({ "sec-fetch-site": "same-site" })).toBeNull();
  });
});
