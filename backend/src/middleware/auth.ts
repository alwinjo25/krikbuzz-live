import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

export type AuthUser = { id:string; email:string; name:string; role:"FAN"|"ADMIN" };
declare global { namespace Express { interface Request { user?: AuthUser } } }

export function requireAuth(req:Request,res:Response,next:NextFunction){
 const header=req.headers.authorization;
 if(!header?.startsWith("Bearer ")) return res.status(401).json({error:"Unauthorized"});
 try{
  const secret=process.env.JWT_SECRET||"development-secret";
  req.user=jwt.verify(header.slice(7),secret) as AuthUser;
  next();
 }catch{return res.status(401).json({error:"Unauthorized"});}
}
export function requireAdmin(req:Request,res:Response,next:NextFunction){
 if(req.user?.role!=="ADMIN") return res.status(403).json({error:"Forbidden"});
 next();
}
