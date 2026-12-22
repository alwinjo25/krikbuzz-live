"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initWebSocketHub = initWebSocketHub;
exports.broadcastToMatch = broadcastToMatch;
const ws_1 = require("ws");
const client_1 = require("@prisma/client");
const ioredis_1 = __importDefault(require("ioredis"));
const prisma = new client_1.PrismaClient();
const clients = new Map();
let wss;
const instanceId = `${process.pid}-${Math.random().toString(36).slice(2)}`;
let publisher = null;
let subscriber = null;
function initWebSocketHub(server) {
    wss = new ws_1.WebSocketServer({ server, path: "/ws" });
    wss.on("connection", async (socket, req) => {
        const url = new URL(req.url || "", "http://localhost");
        const matchId = url.searchParams.get("matchId") || "";
        const since = Number(url.searchParams.get("since") || 0);
        const set = clients.get(matchId) || new Set();
        set.add(socket);
        clients.set(matchId, set);
        socket.on("close", () => set.delete(socket));
        const replayingKey = { socket, replaying: true, pending: [] };
        socket._replay = replayingKey;
        try {
            const missed = await prisma.ball.findMany({
                where: { matchId, seq: { gt: since } },
                orderBy: { seq: "asc" },
            });
            for (const ball of missed)
                socket.send(JSON.stringify({ ...ball, type: "ball", seq: ball.seq }));
            for (const frame of replayingKey.pending) {
                if (frame.seq > since &&
                    !missed.some((ball) => ball.seq === frame.seq))
                    socket.send(JSON.stringify(frame));
            }
            replayingKey.replaying = false;
        }
        catch (error) {
            console.error("WS replay failed", error);
            replayingKey.replaying = false;
        }
    });
}
function fanOutLocal(matchId, frame) {
    const set = clients.get(matchId);
    if (!set)
        return;
    for (const socket of set) {
        if (socket.readyState !== ws_1.WebSocket.OPEN)
            continue;
        const replay = socket._replay;
        if (replay?.replaying) {
            replay.pending.push(frame);
            continue;
        }
        socket.send(JSON.stringify(frame));
    }
}
function setupRedis() {
    if (!process.env.REDIS_URL || publisher)
        return;
    try {
        publisher = new ioredis_1.default(process.env.REDIS_URL, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
        });
        subscriber = new ioredis_1.default(process.env.REDIS_URL, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
        });
        void publisher.connect().catch((e) => console.error("Redis publisher unavailable", e));
        void subscriber.connect().catch((e) => console.error("Redis subscriber unavailable", e));
        void subscriber.psubscribe("match:*").catch((e) => console.error("Redis subscribe unavailable", e));
        subscriber.on("pmessage", (_pattern, channel, message) => {
            try {
                const envelope = JSON.parse(message);
                if (envelope.origin === instanceId)
                    return;
                fanOutLocal(channel.slice("match:".length), envelope.frame);
            }
            catch { }
        });
    }
    catch (error) {
        console.error("Redis pub/sub setup failed", error);
        publisher = null;
        subscriber = null;
    }
}
function broadcastToMatch(matchId, frame) {
    fanOutLocal(matchId, frame);
    if (publisher && process.env.REDIS_URL)
        void publisher
            .publish(`match:${matchId}`, JSON.stringify({ origin: instanceId, frame }))
            .catch((e) => console.error("Redis publish failed", e));
}
setupRedis();
