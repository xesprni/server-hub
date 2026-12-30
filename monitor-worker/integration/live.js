// Only the transport adapter knows how Durable Object sockets and attachments work.
export class Live {
  constructor(ctx) {
    this.ctx = ctx;
  }
  revoke(host) {
    for (const socket of this.ctx.getWebSockets(host))
      socket.close(1008, "revoked");
  }
  invalidate(events, now) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const t = ws.deserializeAttachment();
      if (
        !t ||
        t.expires <= now ||
        !t.actor ||
        events.some((e) => e.id > (t.stamp || 0) && t[e.kind] === e.target)
      )
        ws.close(1008, "expired or revoked");
    }
  }
  count(host) {
    return this.ctx.getWebSockets(host).length;
  }
  audience(host, at) {
    const active = [];
    for (const socket of this.ctx.getWebSockets(host)) {
      if (socket.readyState !== 1) continue;
      if (socket.deserializeAttachment().expires <= at)
        socket.close(1008, "expired");
      else active.push(socket);
    }
    return {
      count: active.length,
      send(frame) {
        const data = JSON.stringify(frame);
        for (const socket of active) {
          try {
            socket.send(data);
          } catch {
            socket.close(1011, "delivery failed");
          }
        }
      },
    };
  }
  defer(job) {
    this.ctx.waitUntil(job.catch(() => console.warn("notification pending")));
  }
}
