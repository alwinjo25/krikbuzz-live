"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.app = exports.prisma = void 0;
exports.createServer = createServer;
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const http_1 = __importDefault(require("http"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const client_1 = require("@prisma/client");
const auth_1 = require("./middleware/auth");
const hub_1 = require("./ws/hub");
const predictions_1 = require("./services/predictions");
const ai_1 = require("./services/ai");
const simulator_1 = require("./services/simulator");
const cors_1 = __importDefault(require("cors"));
exports.prisma = new client_1.PrismaClient();
exports.app = (0, express_1.default)();
const allowedOrigins = [
    process.env.FRONTEND_URL,
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174"
].filter((origin) => Boolean(origin)).flatMap(origin => origin.split(",").map(value => value.trim()));
exports.app.use((0, cors_1.default)({ origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin))
            return callback(null, true);
        return callback(new Error("Origin not allowed by CORS"));
    } }));
exports.app.use(express_1.default.json());
const chatWindows = new Map();
const isBucket = (x) => x === "0-5" || x === "6-10" || x === "11+";
exports.app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
exports.app.post("/api/auth/signup", async (req, res) => {
    try {
        const { email, password, name } = req.body;
        if (typeof email !== "string" || typeof password !== "string" || typeof name !== "string")
            return res.status(400).json({ error: "Invalid signup payload" });
        const passwordHash = await bcryptjs_1.default.hash(password, 12);
        const user = await exports.prisma.user.create({ data: { email, passwordHash, name } });
        const token = jsonwebtoken_1.default.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, process.env.JWT_SECRET || "development-secret", { expiresIn: "7d" });
        res.status(201).json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt } });
    }
    catch (error) {
        if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === "P2002")
            return res.status(409).json({ error: "Email already in use" });
        res.status(500).json({ error: "Signup failed" });
    }
});
exports.app.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string")
        return res.status(400).json({ error: "Invalid login payload" });
    const user = await exports.prisma.user.findUnique({ where: { email } });
    if (!user || !(await bcryptjs_1.default.compare(password, user.passwordHash)))
        return res.status(401).json({ error: "Invalid credentials" });
    const token = jsonwebtoken_1.default.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, process.env.JWT_SECRET || "development-secret", { expiresIn: "7d" });
    res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt } });
});
exports.app.get("/api/matches", async (_req, res) => {
    const matches = await exports.prisma.match.findMany({ orderBy: { id: "asc" } });
    const result = [];
    for (const match of matches) {
        const balls = await exports.prisma.ball.findMany({ where: { matchId: match.id, innings: match.currentInnings } });
        const runs = balls.reduce((n, b) => n + b.totalRuns, 0);
        const wickets = balls.filter(b => b.isWicket).length;
        const legal = balls.filter(b => b.isLegal).length;
        const oversNum = Math.floor(legal / 6);
        const rem = legal % 6;
        const overs = `${oversNum}.${rem}`;
        const runRate = legal ? Number(((runs / (legal / 6))).toFixed(2)) : 0;
        result.push({ ...match, runs, wickets, overs, runRate, scorecard: { runs, wickets, overs, runRate } });
    }
    res.json(result);
});
exports.app.get("/api/matches/:id/balls", async (req, res) => {
    const since = Number(req.query.since ?? 0);
    const matchId = String(req.params.id);
    const balls = await exports.prisma.ball.findMany({ where: { matchId, seq: { gt: Number.isFinite(since) ? since : 0 } }, orderBy: { seq: "asc" } });
    res.json({ balls });
});
exports.app.post("/api/matches/:id/predictions", auth_1.requireAuth, async (req, res) => {
    const matchId = String(req.params.id);
    const { innings, over, bucket } = req.body;
    if (!Number.isInteger(innings) || !Number.isInteger(over) || !isBucket(bucket))
        return res.status(400).json({ error: "Invalid prediction payload" });
    const started = await exports.prisma.ball.findFirst({ where: { matchId, innings, overNum: { gte: over } } });
    if (started)
        return res.status(409).json({ error: "Over has already started" });
    try {
        const prediction = await exports.prisma.prediction.create({ data: { matchId, userId: req.user.id, innings, overNum: over, bucket } });
        res.status(201).json(prediction);
    }
    catch (error) {
        if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === "P2002")
            return res.status(409).json({ error: "Already predicted this over" });
        res.status(500).json({ error: "Could not save prediction" });
    }
});
exports.app.get("/api/matches/:id/leaderboard", async (req, res) => res.json({ leaderboard: await (0, predictions_1.getMatchLeaderboard)(String(req.params.id)) }));
exports.app.post("/api/matches/:id/chat", auth_1.requireAuth, async (req, res) => {
    const matchId = String(req.params.id);
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    if (!text)
        return res.status(400).json({ error: "Message text is required" });
    const now = Date.now();
    const key = req.user.id;
    const timestamps = (chatWindows.get(key) || []).filter(t => now - t < 10000);
    if (timestamps.length >= 5)
        return res.status(429).json({ error: "Rate limit exceeded" });
    timestamps.push(now);
    chatWindows.set(key, timestamps);
    const moderation = await (0, ai_1.moderateChatMessage)(text);
    if (!moderation.allowed)
        return res.status(422).json({ error: "Message blocked by moderation", reason: moderation.reason || "Abusive or toxic content" });
    const message = await exports.prisma.chatMessage.create({ data: { matchId, userId: key, userName: req.user.name, text } });
    (0, hub_1.broadcastToMatch)(matchId, { type: "chat", message });
    res.status(201).json(message);
});
exports.app.post("/api/matches/:id/ask", async (req, res) => {
    const matchId = String(req.params.id);
    const question = typeof req.body.question === "string" ? req.body.question.trim() : "";
    if (!question)
        return res.status(400).json({ error: "Question is required" });
    const match = await exports.prisma.match.findUnique({ where: { id: matchId } });
    if (!match)
        return res.status(404).json({ error: "Match not found" });
    const balls = await exports.prisma.ball.findMany({ where: { matchId, innings: match.currentInnings }, orderBy: { seq: "asc" } });
    const score = balls.reduce((n, b) => n + b.totalRuns, 0);
    const wickets = balls.filter(b => b.isWicket).length;
    const legal = balls.filter(b => b.isLegal).length;
    const overs = `${Math.floor(legal / 6)}.${legal % 6}`;
    const runRate = legal ? Number((score / (legal / 6)).toFixed(2)) : 0;
    const batters = new Map();
    const bowlers = new Map();
    for (const b of balls) {
        const bat = batters.get(b.batter) || { runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
        bat.runs += b.runsOffBat;
        bat.balls += b.isLegal ? 1 : 0;
        if (b.runsOffBat === 4)
            bat.fours++;
        if (b.runsOffBat === 6)
            bat.sixes++;
        if (b.isWicket)
            bat.out = true;
        batters.set(b.batter, bat);
        const bow = bowlers.get(b.bowler) || { wickets: 0, runsConceded: 0, legalBalls: 0 };
        bow.runsConceded += b.totalRuns;
        bow.legalBalls += b.isLegal ? 1 : 0;
        if (b.isWicket)
            bow.wickets++;
        bowlers.set(b.bowler, bow);
    }
    const snapshot = {
        match: { id: match.id, teamA: match.teamA, teamB: match.teamB, status: match.status, innings: match.currentInnings },
        score, wickets, overs, runRate,
        batters: Object.fromEntries([...batters].map(([name, s]) => [name, { runs: s.runs, balls: s.balls, "4s": s.fours, "6s": s.sixes, out: s.out }])),
        bowlers: Object.fromEntries([...bowlers].map(([name, s]) => [name, { wickets: s.wickets, runsConceded: s.runsConceded, legalBalls: s.legalBalls }])),
        last10Balls: balls.slice(-10).map(b => ({ seq: b.seq, overNum: b.overNum, ballInOver: b.ballInOver, isLegal: b.isLegal, runsOffBat: b.runsOffBat, extras: b.extras, extraType: b.extraType, totalRuns: b.totalRuns, isWicket: b.isWicket, wicketType: b.wicketType, batter: b.batter, bowler: b.bowler }))
    };
    const answer = await (0, ai_1.askMatchQuestion)(question, snapshot);
    res.json({ answer });
});
exports.app.post("/api/matches/:id/simulate", auth_1.requireAuth, auth_1.requireAdmin, async (req, res) => {
    const matchId = String(req.params.id);
    const match = await exports.prisma.match.findUnique({ where: { id: matchId } });
    if (!match)
        return res.status(404).json({ error: "Match not found" });
    res.json({ status: "running", matchId: match.id, message: "Ball simulator is active" });
});
function createServer() {
    const server = http_1.default.createServer(exports.app);
    (0, hub_1.initWebSocketHub)(server);
    return server;
}
if (require.main === module) {
    const server = createServer();
    const port = Number(process.env.PORT || 4000);
    server.listen(port, "0.0.0.0", () => console.log(`Krikbuzz Live backend listening on ${port}`));
    (0, simulator_1.startSimulator)("demo");
}
