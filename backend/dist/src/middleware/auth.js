"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireAuth = requireAuth;
exports.requireAdmin = requireAdmin;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer "))
        return res.status(401).json({ error: "Unauthorized" });
    try {
        const secret = process.env.JWT_SECRET || "development-secret";
        req.user = jsonwebtoken_1.default.verify(header.slice(7), secret);
        next();
    }
    catch {
        return res.status(401).json({ error: "Unauthorized" });
    }
}
function requireAdmin(req, res, next) {
    if (req.user?.role !== "ADMIN")
        return res.status(403).json({ error: "Forbidden" });
    next();
}
