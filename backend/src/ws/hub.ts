import { WebSocket, WebSocketServer } from "ws";
import type { Server as HttpServer } from "http";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";

const prisma = new PrismaClient();
const clients = new Map<string, Set<WebSocket>>();
let wss: WebSocketServer;

const instanceId = `${process.pid}-${Math.random().toString(36).slice(2)}`;
let publisher: Redis | null = null;
let subscriber: Redis | null = null;

export function initWebSocketHub(server: HttpServer) {
  wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", async (socket, req) => {
    const url = new URL(req.url || "", "http://localhost");
    const matchId = url.searchParams.get("matchId") || "";
    const since = Number(url.searchParams.get("since") || 0);
    const set = clients.get(matchId) || new Set<WebSocket>();
    set.add(socket);
    clients.set(matchId, set);
    socket.on("close", () => set.delete(socket));

    const replayingKey = { socket, replaying: true, pending: [] as any[] };
    (socket as any)._replay = replayingKey;
    try {
      const missed = await prisma.ball.findMany({
        where: { matchId, seq: { gt: since } },
        orderBy: { seq: "asc" },
      });
      for (const ball of missed)
        socket.send(JSON.stringify({ ...ball, type: "ball", seq: ball.seq }));
      for (const frame of replayingKey.pending) {
        if (
          frame.seq > since &&
          !missed.some((ball: any) => ball.seq === frame.seq)
        )
          socket.send(JSON.stringify(frame));
      }
      replayingKey.replaying = false;
    } catch (error) {
      console.error("WS replay failed", error);
      replayingKey.replaying = false;
    }
  });
}

function fanOutLocal(matchId: string, frame: any) {
  const set = clients.get(matchId);
  if (!set) return;
  for (const socket of set) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    const replay = (socket as any)._replay;
    if (replay?.replaying) {
      replay.pending.push(frame);
      continue;
    }
    socket.send(JSON.stringify(frame));
  }
}

function setupRedis() {
  if (!process.env.REDIS_URL || publisher) return;
  try {
    publisher = new Redis(process.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    subscriber = new Redis(process.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    void publisher.connect().catch((e) =>
      console.error("Redis publisher unavailable", e)
    );
    void subscriber.connect().catch((e) =>
      console.error("Redis subscriber unavailable", e)
    );
    void subscriber.psubscribe("match:*").catch((e) =>
      console.error("Redis subscribe unavailable", e)
    );
    subscriber.on("pmessage", (_pattern, channel, message) => {
      try {
        const envelope = JSON.parse(message);
        if (envelope.origin === instanceId) return;
        fanOutLocal(channel.slice("match:".length), envelope.frame);
      } catch {}
    });
  } catch (error) {
    console.error("Redis pub/sub setup failed", error);
    publisher = null;
    subscriber = null;
  }
}

export function broadcastToMatch(matchId: string, frame: any) {
  fanOutLocal(matchId, frame);
  if (publisher && process.env.REDIS_URL)
    void publisher
      .publish(`match:${matchId}`, JSON.stringify({ origin: instanceId, frame }))
      .catch((e) => console.error("Redis publish failed", e));
}

setupRedis();
