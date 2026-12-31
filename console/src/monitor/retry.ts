// Bound both the wait and consecutive failed handshakes. A socket opening
// without a valid payload does not restart the retry budget.
export const retryLimit = 6;
export const backoff = (attempt: number, random = Math.random()) =>
  Math.min(
    30000,
    Math.round(2000 * 2 ** Math.min(attempt, 4) * (0.8 + 0.4 * random)),
  );
