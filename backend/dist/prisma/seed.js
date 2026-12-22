"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("@prisma/client");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const prisma = new client_1.PrismaClient();
async function main() {
    await prisma.match.upsert({ where: { id: "demo" }, update: {}, create: { id: "demo", teamA: "India", teamB: "Australia", status: client_1.MatchStatus.LIVE, currentInnings: 1, currentSeq: 0 } });
    await prisma.user.upsert({ where: { email: "admin@krikbuzz.live" }, update: {}, create: { email: "admin@krikbuzz.live", passwordHash: await bcryptjs_1.default.hash("Admin@123", 12), name: "Krikbuzz Admin", role: client_1.Role.ADMIN } });
    await prisma.user.upsert({ where: { email: "fan@krikbuzz.live" }, update: {}, create: { email: "fan@krikbuzz.live", passwordHash: await bcryptjs_1.default.hash("Fan@123", 12), name: "Demo Fan", role: client_1.Role.FAN } });
}
main().catch(e => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
