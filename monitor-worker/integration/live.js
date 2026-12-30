// Only the transport adapter knows how Durable Object sockets and attachments work.
export class Live {
  constructor(ctx) {
    this.ctx = ctx;
  }
  revoke(host) {
    for (const socket of this.ctx.getWebSockets(host))
      socket.close(1008, "revoked");
  }
  count() {
    return this.ctx.getWebSockets().length;
  }
  audience(host, at) {
    const active = [];
    for (const socket of this.ctx.getWebSockets(host)) {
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
