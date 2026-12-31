export const fail = (status = 400) =>
  new Response("Request refused", {
    status,
    headers:
      status === 429
        ? { "Retry-After": "60", "Cache-Control": "no-store" }
        : { "Cache-Control": "no-store" },
  });
export const reply = (data) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });

export const valid = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(s);
