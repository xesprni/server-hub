export class Queries {
  constructor({ state, history }) {
    this.state = state;
    this.history = history;
  }
  // An empty page is authoritative only for identities explicitly present in this snapshot.
  async epochs(hosts, expected, until) {
    const configs = await Promise.all(hosts.map((h) => this.state.host(h)));
    const matched = [],
      pending = [];
    for (const [i, h] of hosts.entries()) {
      const cfg = configs[i],
        generation = cfg?.generation ?? 0;
      if (expected && (!cfg || expected[h] !== generation)) continue;
      matched.push([h, generation]);
      if (
        until &&
        (Object.values(cfg?.frames ?? {}).some((f) => f.at < until) ||
          (cfg && !cfg.packed))
      )
        pending.push(h);
    }
    return { epochs: Object.fromEntries(matched), pending };
  }
  async historyFor(hosts, v) {
    const { epochs, pending } = await this.epochs(hosts, v.epochs, v.until);
    const rows = await this.history.history(Object.keys(epochs), v, epochs);
    return v.epochs ? { epochs, pending, rows } : rows;
  }
  async incidents(hosts, after, expected) {
    const { epochs } = await this.epochs(hosts, expected);
    if (after == null)
      return this.history.incidents(Object.keys(epochs), epochs);
    const page = await this.history.incremental(epochs, after);
    if (page.invalid?.length && !expected) throw Error("invalid feed identity");
    for (const host of page.invalid ?? []) delete epochs[host];
    delete page.invalid;
    return expected ? { ...page, epochs } : page;
  }
}
