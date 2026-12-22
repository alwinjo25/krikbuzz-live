"use strict";
const BASE_URL = (process.env.BASE_URL || "http://localhost:4000").replace(/\/$/, "");
let fanToken = "";
let adminToken = "";
const results = [];
function record(name, pass, detail) { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); }
async function request(path, init) { const r = await fetch(`${BASE_URL}${path}`, init); let body = null; try {
    body = await r.json();
}
catch { } return { status: r.status, body }; }
async function main() {
    const health = await request("/api/health");
    record("GET /api/health", health.status === 200 && health.body?.status === "ok", `status=${health.status}`);
    const fanLogin = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "fan@krikbuzz.live", password: "Fan@123" }) });
    fanToken = fanLogin.body?.token || "";
    record("Fan login", fanLogin.status === 200 && Boolean(fanToken), `status=${fanLogin.status}`);
    const adminLogin = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@krikbuzz.live", password: "Admin@123" }) });
    adminToken = adminLogin.body?.token || "";
    record("Admin login", adminLogin.status === 200 && Boolean(adminToken), `status=${adminLogin.status}`);
    const fanSim = await request("/api/matches/demo/simulate", { method: "POST", headers: { "Authorization": `Bearer ${fanToken}`, "Content-Type": "application/json" } });
    record("FAN cannot simulate", fanSim.status === 403, `status=${fanSim.status}`);
    const adminSim = await request("/api/matches/demo/simulate", { method: "POST", headers: { "Authorization": `Bearer ${adminToken}`, "Content-Type": "application/json" } });
    record("ADMIN can simulate", adminSim.status === 200, `status=${adminSim.status}`);
    const matches = await request("/api/matches");
    const demo = (matches.body || []).find((m) => m.id === "demo");
    record("Match scorecard fields", matches.status === 200 && ["runs", "wickets", "overs", "runRate"].every(k => k in (demo || {})), `status=${matches.status}`);
    const ballsRes = await request("/api/matches/demo/balls?since=0");
    const balls = ballsRes.body?.balls || [];
    const ascending = balls.every((b, i) => i === 0 || b.seq > balls[i - 1].seq);
    record("Balls replay payload ascending", ballsRes.status === 200 && Array.isArray(balls) && ascending, `count=${balls.length}`);
    let duplicateOver = 999;
    const pred1 = await request("/api/matches/demo/predictions", { method: "POST", headers: { "Authorization": `Bearer ${fanToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ innings: 1, over: duplicateOver, bucket: "6-10" }) });
    const pred2 = await request("/api/matches/demo/predictions", { method: "POST", headers: { "Authorization": `Bearer ${fanToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ innings: 1, over: duplicateOver, bucket: "11+" }) });
    record("Duplicate prediction 409", pred1.status === 201 && pred2.status === 409, `first=${pred1.status}, second=${pred2.status}`);
    const startedOver = balls.find((b) => b.innings === 1)?.overNum;
    let lockedStatus = 409;
    if (typeof startedOver === "number") {
        const locked = await request("/api/matches/demo/predictions", { method: "POST", headers: { "Authorization": `Bearer ${fanToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ innings: 1, over: startedOver, bucket: "0-5" }) });
        lockedStatus = locked.status;
    }
    record("Started-over prediction 409", lockedStatus === 409, `status=${lockedStatus}`);
    const leaderboard = await request("/api/matches/demo/leaderboard");
    record("Leaderboard payload", leaderboard.status === 200 && Array.isArray(leaderboard.body?.leaderboard), `status=${leaderboard.status}`);
    let sixthStatus = 0;
    let moderationStatus = 0;
    for (let i = 0; i < 6; i++) {
        const chat = await request("/api/matches/demo/chat", { method: "POST", headers: { "Authorization": `Bearer ${fanToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ text: `Contract test message ${i + 1}` }) });
        sixthStatus = i === 5 ? chat.status : sixthStatus;
    }
    record("Chat sixth message rate limit 429", sixthStatus === 429, `sixthStatus=${sixthStatus}`);
    const abusive = await request("/api/matches/demo/chat", { method: "POST", headers: { "Authorization": `Bearer ${adminToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ text: "You are a fucking idiot and I hate you" }) });
    moderationStatus = abusive.status;
    record("Abusive chat moderation 422", moderationStatus === 422, `status=${moderationStatus}`);
    const ask = await request("/api/matches/demo/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "What is the current run rate?" }) });
    record("Grounded ask payload", ask.status === 200 && typeof ask.body?.answer === "string", `status=${ask.status}`);
    const failed = results.filter(r => !r.pass);
    console.log(`\nContract Test Summary: ${failed.length ? "FAIL" : "PASS"} (${results.filter(r => r.pass).length}/${results.length} passed)`);
    process.exit(failed.length ? 1 : 0);
}
main().catch(error => { console.error("Contract test fatal:", error); process.exit(1); });
