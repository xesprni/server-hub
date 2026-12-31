import { fail, reply, valid } from "../runtime/http.js";
import { Queries } from "./queries.js";
export function routes(m) {
  const service = new Queries(m);
  const query = async ({ path, v }) => {
    const hosts = v.hosts ?? [v.host];
    if (
      !Array.isArray(hosts) ||
      !hosts.length ||
      hosts.length > 30 ||
      !hosts.every(valid) ||
      (v.epochs != null &&
        !hosts.every(
          (h) =>
            Object.hasOwn(v.epochs, h) &&
            Number.isSafeInteger(v.epochs[h]) &&
            v.epochs[h] >= 0,
        ))
    )
      return fail();
    if (path === "/incidents") {
      if (v.after != null && (!Number.isSafeInteger(v.after) || v.after < 0))
        return fail();
      return reply(await service.incidents(hosts, v.after, v.epochs));
    }
    if (
      !Number.isSafeInteger(v.from) ||
      !Number.isSafeInteger(v.until) ||
      v.until <= v.from ||
      v.until - v.from > 32 * 86400 ||
      (v.cursor != null &&
        (!Number.isSafeInteger(v.cursor.at) ||
          !valid(v.cursor.host) ||
          !valid(v.cursor.source))) ||
      v.offset > 0
    )
      return fail();
    return reply(await service.historyFor(hosts, v));
  };
  return { "/history": query, "/incidents": query };
}
