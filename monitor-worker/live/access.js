import { time } from "../runtime/clock.js";
export class Access {
  constructor({ state, tickets, live }) {
    this.state = state;
    this.tickets = tickets;
    this.live = live;
  }
  async invalidate(events) {
    await this.tickets.invalidate(events);
    this.live.invalidate(events, time());
  }
  async issue(
    hash,
    {
      host,
      actor = "control",
      role,
      session,
      stamp = 0,
      expires,
      generation,
      epochs,
    },
  ) {
    const at = time(),
      t = {
        host,
        actor,
        role,
        session,
        stamp,
        until: at + 60,
        expires: Math.min(at + 900, expires ?? at + 900),
      };
    if (host === "!fleet") {
      t.epochs = epochs;
      if (!epochs || JSON.stringify(t).length > 1800) return false;
    } else {
      const cfg = await this.state.host(host);
      if (!cfg || (generation != null && (cfg.generation ?? 0) !== generation))
        return false;
      t.generation = cfg.generation ?? 0;
    }
    if (
      !Number.isSafeInteger(t.expires) ||
      t.expires <= at ||
      !Number.isSafeInteger(stamp) ||
      !(await this.tickets.authorized(t))
    )
      return false;
    await this.tickets.ticket(hash, t);
    return true;
  }
  async redeem(hash) {
    const t = await this.tickets.consume(hash);
    return t?.actor &&
      t.until >= time() &&
      t.expires > time() &&
      (t.epochs ||
        (Number.isSafeInteger(t.generation) &&
          t.generation === (await this.state.host(t.host))?.generation)) &&
      (await this.tickets.authorized(t))
      ? t
      : null;
  }
}
