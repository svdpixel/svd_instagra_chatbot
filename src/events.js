import { createHash } from "node:crypto";

// A short, stable reference correlates a webhook, decision and echo without storing the DM.
export function messageRef(mid) {
  return mid ? createHash("sha256").update(String(mid)).digest("hex").slice(0, 16) : undefined;
}

export function record(log, customer, event, ref, reason, extra = {}) {
  log.log(JSON.stringify({
    at: new Date().toISOString(), channel: "instagram", customer, event, ref, reason, ...extra,
  }));
}
