import "dotenv/config";
import express, { Request, Response } from "express";
import http from "http";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { PrismaClient, Prisma } from "@prisma/client";
import { requireAuth, requireAdmin } from "./middleware/auth";
import { initWebSocketHub, broadcastToMatch } from "./ws/hub";
import { getMatchLeaderboard, scoreOverPredictions } from "./services/predictions";
import { askMatchQuestion, moderateChatMessage } from "./services/ai";
import { startSimulator } from "./services/simulator";
import cors from "cors";

const prisma=new PrismaClient();
const app=express();
const allowedOrigins=[
 process.env.FRONTEND_URL,
 "http://localhost:5173",
 "http://localhost:5174",
 "http://127.0.0.1:5173",
 "http://127.0.0.1:5174"
].filter((origin):origin is string=>Boolean(origin)).flatMap(origin=>origin.split(",").map(value=>value.trim()));
app.use(cors({origin:(origin,callback)=>{
 if(!origin||allowedOrigins.includes(origin))return callback(null,true);
 return callback(new Error("Origin not allowed by CORS"));
}}));
app.use(express.json());

const chatWindows=new Map<string,number[]>();
const isBucket=(x:any):x is "0-5"|"6-10"|"11+"=>x=== "0-5"||x=== "6-10"||x=== "11+";

app.get("/api/health",(_req,res)=>res.json({status:"ok"}));

app.post("/api/auth/signup",async(req,res)=>{
 try{
  const {email,password,name}=req.body;
  if(typeof email!=="string"||typeof password!=="string"||typeof name!=="string") return res.status(400).json({error:"Invalid signup payload"});
  const passwordHash=await bcrypt.hash(password,12);
  const user=await prisma.user.create({data:{email,passwordHash,name}});
  const token=jwt.sign({id:user.id,email:user.email,name:user.name,role:user.role},process.env.JWT_SECRET||"development-secret",{expiresIn:"7d"});
  res.status(201).json({token,user:{id:user.id,email:user.email,name:user.name,role:user.role,createdAt:user.createdAt}});
 }catch(error:any){
  if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002") return res.status(409).json({error:"Email already in use"});
  res.status(500).json({error:"Signup failed"});
 }
});

app.post("/api/auth/login",async(req,res)=>{
 const {email,password}=req.body;
 if(typeof email!=="string"||typeof password!=="string") return res.status(400).json({error:"Invalid login payload"});
 const user=await prisma.user.findUnique({where:{email}});
 if(!user||!(await bcrypt.compare(password,user.passwordHash))) return res.status(401).json({error:"Invalid credentials"});
 const token=jwt.sign({id:user.id,email:user.email,name:user.name,role:user.role},process.env.JWT_SECRET||"development-secret",{expiresIn:"7d"});
 res.json({token,user:{id:user.id,email:user.email,name:user.name,role:user.role,createdAt:user.createdAt}});
});

app.get("/api/matches",async(_req,res)=>{
 const matches=await prisma.match.findMany({orderBy:{id:"asc"}});
 const result=[];
 for(const match of matches){
  const balls=await prisma.ball.findMany({where:{matchId:match.id,innings:match.currentInnings}});
  const runs=balls.reduce((n,b)=>n+b.totalRuns,0);
  const wickets=balls.filter(b=>b.isWicket).length;
  const legal=balls.filter(b=>b.isLegal).length;
  const oversNum=Math.floor(legal/6); const rem=legal%6;
  const overs=`${oversNum}.${rem}`;
  const runRate=legal?Number(((runs/(legal/6))).toFixed(2)):0;
  result.push({...match,runs,wickets,overs,runRate,scorecard:{runs,wickets,overs,runRate}});
 }
 res.json(result);
});

app.get("/api/matches/:id/balls",async(req,res)=>{
 const since=Number(req.query.since??0);
 const matchId=String(req.params.id);
 const balls=await prisma.ball.findMany({where:{matchId,seq:{gt:Number.isFinite(since)?since:0}},orderBy:{seq:"asc"}});
 res.json({balls});
});

app.post("/api/matches/:id/predictions",requireAuth,async(req,res)=>{
 const matchId=String(req.params.id);
 const {innings,over,bucket}=req.body;
 if(!Number.isInteger(innings)||!Number.isInteger(over)||!isBucket(bucket)) return res.status(400).json({error:"Invalid prediction payload"});
 const started=await prisma.ball.findFirst({where:{matchId,innings,overNum:{gte:over}}});
 if(started) return res.status(409).json({error:"Over has already started"});
 try{
  const prediction=await prisma.prediction.create({data:{matchId,userId:req.user!.id,innings,overNum:over,bucket}});
  res.status(201).json(prediction);
 }catch(error:any){
  if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002") return res.status(409).json({error:"Already predicted this over"});
  res.status(500).json({error:"Could not save prediction"});
 }
});

app.get("/api/matches/:id/leaderboard",async(req,res)=>res.json({leaderboard:await getMatchLeaderboard(String(req.params.id))}));

app.post("/api/matches/:id/chat",requireAuth,async(req,res)=>{
 const matchId=String(req.params.id);
 const text=typeof req.body.text=== "string"?req.body.text.trim():"";
 if(!text) return res.status(400).json({error:"Message text is required"});
 const now=Date.now(); const key=req.user!.id;
 const timestamps=(chatWindows.get(key)||[]).filter(t=>now-t<10000);
 if(timestamps.length>=5) return res.status(429).json({error:"Rate limit exceeded"});
 timestamps.push(now); chatWindows.set(key,timestamps);

 const moderation=await moderateChatMessage(text);
 if(!moderation.allowed) return res.status(422).json({error:"Message blocked by moderation",reason:moderation.reason||"Abusive or toxic content"});
 const message=await prisma.chatMessage.create({data:{matchId,userId:key,userName:req.user!.name,text}});
 broadcastToMatch(matchId,{type:"chat",message});
 res.status(201).json(message);
});

app.post("/api/matches/:id/ask",async(req,res)=>{
 const matchId=String(req.params.id);
 const question=typeof req.body.question=== "string"?req.body.question.trim():"";
 if(!question) return res.status(400).json({error:"Question is required"});
 const match=await prisma.match.findUnique({where:{id:matchId}});
 if(!match) return res.status(404).json({error:"Match not found"});
 const balls=await prisma.ball.findMany({where:{matchId,innings:match.currentInnings},orderBy:{seq:"asc"}});
 const score=balls.reduce((n,b)=>n+b.totalRuns,0);
 const wickets=balls.filter(b=>b.isWicket).length;
 const legal=balls.filter(b=>b.isLegal).length;
 const overs=`${Math.floor(legal/6)}.${legal%6}`;
 const runRate=legal?Number((score/(legal/6)).toFixed(2)):0;
 const batters=new Map<string,{runs:number;balls:number;fours:number;sixes:number;out:boolean}>();
 const bowlers=new Map<string,{wickets:number;runsConceded:number;legalBalls:number}>();
 for(const b of balls){
  const bat=batters.get(b.batter)||{runs:0,balls:0,fours:0,sixes:0,out:false};
  bat.runs+=b.runsOffBat; bat.balls+=b.isLegal?1:0; if(b.runsOffBat===4) bat.fours++; if(b.runsOffBat===6) bat.sixes++; if(b.isWicket) bat.out=true;
  batters.set(b.batter,bat);
  const bow=bowlers.get(b.bowler)||{wickets:0,runsConceded:0,legalBalls:0};
  bow.runsConceded+=b.totalRuns; bow.legalBalls+=b.isLegal?1:0; if(b.isWicket) bow.wickets++;
  bowlers.set(b.bowler,bow);
 }
 const snapshot={
  match:{id:match.id,teamA:match.teamA,teamB:match.teamB,status:match.status,innings:match.currentInnings},
  score,wickets,overs,runRate,
  batters:Object.fromEntries([...batters].map(([name,s])=>[name,{runs:s.runs,balls:s.balls,"4s":s.fours,"6s":s.sixes,out:s.out}])),
  bowlers:Object.fromEntries([...bowlers].map(([name,s])=>[name,{wickets:s.wickets,runsConceded:s.runsConceded,legalBalls:s.legalBalls}])),
  last10Balls:balls.slice(-10).map(b=>({seq:b.seq,overNum:b.overNum,ballInOver:b.ballInOver,isLegal:b.isLegal,runsOffBat:b.runsOffBat,extras:b.extras,extraType:b.extraType,totalRuns:b.totalRuns,isWicket:b.isWicket,wicketType:b.wicketType,batter:b.batter,bowler:b.bowler}))
 };
 const answer=await askMatchQuestion(question,snapshot);
 res.json({answer});
});

app.post("/api/matches/:id/simulate",requireAuth,requireAdmin,async(req,res)=>{
 const matchId=String(req.params.id);
 const match=await prisma.match.findUnique({where:{id:matchId}});
 if(!match) return res.status(404).json({error:"Match not found"});
 res.json({status:"running",matchId:match.id,message:"Ball simulator is active"});
});

function createServer(){
 const server=http.createServer(app);
 initWebSocketHub(server);
 return server;
}

if(!process.env.VERCEL&&require.main===module){
 const server=createServer();
 const port=Number(process.env.PORT||4000);
 server.listen(port,"0.0.0.0",()=>console.log(`Krikbuzz Live backend listening on ${port}`));
 startSimulator("demo");
}

export = app;
