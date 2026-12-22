"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bucketIndex = bucketIndex;
exports.scorePredictionPoints = scorePredictionPoints;
exports.getMatchLeaderboard = getMatchLeaderboard;
exports.scoreOverPredictions = scoreOverPredictions;
const client_1 = require("@prisma/client");
const hub_1 = require("../ws/hub");
const prisma = new client_1.PrismaClient();
function bucketIndex(bucket) {
    if (bucket === "0-5")
        return 0;
    if (bucket === "6-10")
        return 1;
    return 2;
}
function scorePredictionPoints(predicted, actual) {
    const distance = Math.abs(bucketIndex(predicted) - bucketIndex(actual));
    return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
async function getMatchLeaderboard(matchId) {
    const totals = await prisma.prediction.groupBy({ by: ["userId"], where: { matchId, pointsAwarded: { not: null } }, _sum: { pointsAwarded: true } });
    const users = await prisma.user.findMany({ where: { id: { in: totals.map(x => x.userId) } } });
    const names = new Map(users.map(u => [u.id, u.name]));
    return totals.map(t => ({ userId: t.userId, name: names.get(t.userId) || "Unknown", points: t._sum.pointsAwarded || 0 })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}
async function scoreOverPredictions(matchId, innings, overNum) {
    const balls = await prisma.ball.findMany({ where: { matchId, innings, overNum }, select: { totalRuns: true } });
    const actualRuns = balls.reduce((sum, b) => sum + b.totalRuns, 0);
    const actualBucket = actualRuns <= 5 ? "0-5" : actualRuns <= 10 ? "6-10" : "11+";
    const actualIdx = bucketIndex(actualBucket);
    const predictions = await prisma.prediction.findMany({ where: { matchId, innings, overNum, pointsAwarded: null } });
    await prisma.$transaction(predictions.map(p => {
        const points = scorePredictionPoints(p.bucket, actualBucket);
        return prisma.prediction.update({ where: { id: p.id }, data: { pointsAwarded: points } });
    }));
    (0, hub_1.broadcastToMatch)(matchId, { type: "leaderboard", leaderboard: await getMatchLeaderboard(matchId) });
}
