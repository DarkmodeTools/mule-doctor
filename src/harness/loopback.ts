// A closed SAM 3.0 subset for disposable test instances. Only relay opaque
// datagrams and stream bytes. No KAD parsing, canned hits or outbound sockets.
import { randomBytes } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { once } from "node:events";

function destination() {
  const raw = Buffer.concat([randomBytes(384), Buffer.alloc(3)]);
  return {
    raw,
    pub: raw.toString("base64").replaceAll("+", "-").replaceAll("/", "~"),
    secret: randomBytes(32).toString("hex"),
  };
}

class Endpoint {
  readonly kad = destination();
  readonly stream = destination();
  readonly id = randomBytes(16);
  readonly sockets = new Set<Socket>();
  readonly accepts = new Set<Socket>();
  datagram?: Socket;
  private readonly server = createServer();

  async start(peers: Endpoint[]) {
    this.server.on("connection", (socket) => {
      if (this.sockets.size >= 64) {
        socket.destroy();
        return;
      }
      this.sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        this.sockets.delete(socket);
        this.accepts.delete(socket);
        if (socket === this.datagram) this.datagram = undefined;
      });
      this.handle(socket, peers);
    });
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    const addr = this.server.address();
    if (!addr || typeof addr === "string") throw new Error("Cannot bind local SAM bridge");
    return addr.port;
  }

  close() {
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
  }

  private handle(socket: Socket, peers: Endpoint[]) {
    let buffer = Buffer.alloc(0);
    let pending: { size: number; dest: string } | undefined;
    let hello = false;
    let generated = 0;
    const receive = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (pending) {
          if (buffer.length < pending.size) return;
          const { size, dest } = pending;
          const peer = peers.find((e) => e.kad.pub === dest);
          if (peer?.datagram && peer.datagram.writableLength < 1024 * 1024) {
            peer.datagram.write(
              "DATAGRAM RECEIVED DESTINATION=" + this.kad.pub + " SIZE=" + size + "\n",
            );
            peer.datagram.write(buffer.subarray(0, size));
          }
          buffer = buffer.subarray(size);
          pending = undefined;
          continue;
        }
        const end = buffer.indexOf(10);
        if (end > 4096 || (end < 0 && buffer.length > 4096)) return socket.destroy();
        if (end < 0) return;
        const [verb, action, ...args] = buffer.subarray(0, end).toString("ascii").trim().split(" ");
        buffer = buffer.subarray(end + 1);
        const field = (key: string) =>
          args.find((a) => a.startsWith(key + "="))?.slice(key.length + 1);
        const dest = field("DESTINATION");
        const cmd = verb + " " + action;
        if (cmd === "HELLO VERSION" && !hello) {
          hello = true;
          socket.write("HELLO REPLY RESULT=OK VERSION=3.0\n");
        } else if (!hello) return socket.destroy();
        else if (cmd === "DEST GENERATE" && generated < 2) {
          const key = generated++ === 0 ? this.kad : this.stream;
          socket.write("DEST REPLY PUB=" + key.pub + " PRIV=" + key.secret + "\n");
        } else if (cmd === "SESSION CREATE") {
          if (field("STYLE") === "DATAGRAM" && dest === this.kad.secret) this.datagram = socket;
          else if (field("STYLE") !== "STREAM" || dest !== this.stream.secret)
            return socket.destroy();
          socket.write("SESSION STATUS RESULT=OK\n");
        } else if (cmd === "DATAGRAM SEND" && this.datagram === socket && dest) {
          const size = Number(field("SIZE"));
          if (!Number.isInteger(size) || size < 1 || size > 32768) return socket.destroy();
          pending = { size, dest };
        } else if (cmd === "STREAM ACCEPT") {
          this.accepts.add(socket);
          socket.write("STREAM STATUS RESULT=OK\n");
          socket.off("data", receive);
          socket.pause();
          return;
        } else if (cmd === "STREAM CONNECT") {
          const peer = peers.find((e) => e.stream.pub === dest);
          const listener = peer?.accepts.values().next().value;
          if (!peer || !listener) return socket.end("STREAM STATUS RESULT=CANT_REACH_PEER\n");
          peer.accepts.delete(listener);
          socket.off("data", receive);
          socket.write("STREAM STATUS RESULT=OK\n");
          listener.write(this.stream.pub + "\n");
          if (buffer.length) listener.write(buffer);
          socket.pipe(listener).pipe(socket);
          return;
        } else return socket.destroy();
      }
    };
    socket.on("data", receive);
  }
}

// iMule v2 contacts and preferences use the same on-disk byte order for IDs.
export async function startLoopback(dirs: string[]) {
  const endpoints = dirs.map(() => new Endpoint());
  const close = () => endpoints.forEach((node) => node.close());
  try {
    const ports: number[] = [];
    for (const [i, node] of endpoints.entries()) {
      const peers = endpoints.filter((e) => e !== node);
      const seeds = i === 2 ? peers : [endpoints[2]];
      const contact = Buffer.concat([
        Buffer.from([0, 0, 0, 0, 2, 0, 0, 0, seeds.length, 0, 0, 0]),
        ...seeds.flatMap((peer) => [Buffer.from([8]), peer.id, peer.kad.raw, Buffer.alloc(9)]),
      ]);
      await writeFile(
        join(dirs[i], "preferencesKad.dat"),
        Buffer.concat([Buffer.alloc(2), node.id, Buffer.alloc(1)]),
        { flag: "wx" },
      );
      for (const name of ["nodes.dat", "nodes.initseed.dat", "nodes.fallback.dat"]) {
        await writeFile(join(dirs[i], name), contact, { flag: "wx" });
      }
      ports.push(await node.start(peers));
    }
    // Synthetic public KadIDs only. iMule stores each of the four words
    // little-endian. Convert a copy to display order for XOR comparisons.
    const kadIds = endpoints.map((node) => Buffer.from(node.id).swap32().toString("hex"));
    return { ports, close, kadIds };
  } catch (error) {
    close();
    throw error;
  }
}
