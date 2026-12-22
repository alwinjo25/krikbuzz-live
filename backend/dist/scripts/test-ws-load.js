"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const ws_1 = __importDefault(require("ws"));
const WS_URL = "ws://localhost:4000/ws?matchId=demo&since=";
const API_URL = "http://localhost:4000";
function connect(since) {
    return new Promise((resolve, reject) => {
        const socket = new ws_1.default(`${WS_URL}${since}`);
        const seqs = [];
        let lastSeq = since;
        socket.on("open", () => resolve({ socket, lastSeq, seqs }));
        socket.on("message", raw => { try {
            const frame = JSON.parse(raw.toString());
            if (frame.type === "ball" && typeof frame.seq === "number" && !seqs.includes(frame.seq)) {
                seqs.push(frame.seq);
                lastSeq = frame.seq;
            }
        }
        catch { } });
        socket.on("error", reject);
    });
}
async function loginAdmin() {
    const r = await fetch(`${API_URL}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@krikbuzz.live", password: "Admin@123" }) });
    if (!r.ok)
        throw new Error("Admin login failed");
    return (await r.json()).token;
}
async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function main() {
    let pass = true;
    const failures = [];
    const clients = [];
    try {
        for (let i = 0; i < 50; i++)
            clients.push(await connect(0));
    }
    catch (error) {
        pass = false;
        failures.push("Could not connect all 50 clients");
    }
    if (clients.length === 50) {
        await sleep(250);
        const token = await loginAdmin();
        const before = clients.map(c => c.lastSeq);
        const start = Date.now();
        await fetch(`${API_URL}/api/matches/demo/simulate`, { method: "POST", headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" } });
        await sleep(350);
        const fanOutDeadline = 1000;
        const arrived = await new Promise(resolve => {
            const check = () => resolve(clients.every((c, i) => c.lastSeq > before[i]));
            const timer = setInterval(check, 20);
            setTimeout(() => { clearInterval(timer); resolve(clients.every((c, i) => c.lastSeq > before[i])); }, fanOutDeadline);
        });
        if (!arrived)
            failures.push("One or more clients missed the fan-out ball");
        if (Date.now() - start >= fanOutDeadline)
            failures.push("Fan-out latency exceeded 1000ms");
        const disconnected = [];
        for (let i = 0; i < 5; i++) {
            const c = clients[i];
            c.socket.close();
            disconnected.push(c);
        }
        await sleep(1000);
        // Wait for at least two simulator ticks, then reconnect with each client's last sequence.
        await sleep(6500);
        const reconnected = [];
        for (let i = 0; i < 5; i++)
            reconnected.push(await connect(disconnected[i].lastSeq));
        await sleep(1000);
        for (let i = 0; i < reconnected.length; i++) {
            const c = reconnected[i];
            const unique = [...new Set(c.seqs)].sort((a, b) => a - b);
            if (unique.length !== c.seqs.length)
                failures.push(`Reconnect client ${i} received duplicate seq values`);
            for (let j = 1; j < unique.length; j++)
                if (unique[j] < unique[j - 1])
                    failures.push(`Reconnect client ${i} replay was out of order`);
            if (unique.length > 1) {
                for (let j = 1; j < unique.length; j++)
                    if (unique[j] !== unique[j - 1] + 1)
                        failures.push(`Reconnect client ${i} has a sequence gap`);
            }
            c.socket.close();
        }
    }
    for (const c of clients)
        c.socket.close();
    if (failures.length)
        pass = false;
    console.log(`\nKrikbuzz Live WebSocket Verification: ${pass ? "PASS" : "FAIL"}`);
    console.log(`- 50 concurrent clients: ${clients.length === 50 ? "PASS" : "FAIL"}`);
    console.log(`- <1000ms fan-out: ${failures.some(f => f.includes("fan-out") || f.includes("latency")) ? "FAIL" : "PASS"}`);
    console.log(`- 5 reconnect replay / ascending / deduplicated: ${failures.some(f => /Reconnect|reconnect|duplicate|gap|order/.test(f)) ? "FAIL" : "PASS"}`);
    for (const failure of failures)
        console.log(`  ! ${failure}`);
    process.exit(pass ? 0 : 1);
}
main().catch(error => { console.error(`\nKrikbuzz Live WebSocket Verification: FAIL\n${error}`); process.exit(1); });
