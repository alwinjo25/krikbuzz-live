import { PrismaClient } from "@prisma/client";
import { broadcastToMatch } from "../ws/hub";
import { generateBallCommentary, generateInningsSummary } from "./ai";
import { scoreOverPredictions } from "./predictions";

const prisma=new PrismaClient();
const batters=["Rohit","Gill","Virat","Iyer","Rahul","Hardik"];
const bowlers=["Starc","Cummins","Hazlewood","Zampa"];
const summaryRequested=new Set<string>();

function weightedBall(){
 const r=Math.random();
 if(r<0.08) return {runsOffBat:0,extras:1,extraType:"WIDE" as const,isWicket:false};
 if(r<0.12) return {runsOffBat:0,extras:1,extraType:"NO_BALL" as const,isWicket:false};
 if(r<0.18) return {runsOffBat:0,extras:0,extraType:"NONE" as const,isWicket:true,wicketType:"BOWLED"};
 if(r<0.43) return {runsOffBat:0,extras:0,extraType:"NONE" as const,isWicket:false};
 if(r<0.62) return {runsOffBat:1,extras:0,extraType:"NONE" as const,isWicket:false};
 if(r<0.76) return {runsOffBat:2,extras:0,extraType:"NONE" as const,isWicket:false};
 if(r<0.86) return {runsOffBat:3,extras:0,extraType:"NONE" as const,isWicket:false};
 if(r<0.96) return {runsOffBat:4,extras:0,extraType:"NONE" as const,isWicket:false};
 return {runsOffBat:6,extras:0,extraType:"NONE" as const,isWicket:false};
}

export function startSimulator(matchId="demo"){
 let timer:NodeJS.Timeout|undefined;
 const tick=async()=>{
  try{
   const match=await prisma.match.findUnique({where:{id:matchId}}); if(!match) return;
   const innings=match.currentInnings;
   const legalCount=await prisma.ball.count({where:{matchId,innings,isLegal:true}});
   const overNum=Math.floor(legalCount/6);
   const ballInOver=(legalCount%6)+1;
   const event=weightedBall();
   const isLegal=event.extraType!=="WIDE"&&event.extraType!=="NO_BALL";
   const ballInLegalPosition=isLegal?ballInOver:((legalCount%6)+1);
   const seq=match.currentSeq+1;
   const totalRuns=event.runsOffBat+event.extras;
   const ball=await prisma.ball.create({data:{matchId,seq,innings,overNum,ballInOver:ballInLegalPosition,isLegal,runsOffBat:event.runsOffBat,extras:event.extras,extraType:event.extraType,totalRuns,isWicket:event.isWicket,wicketType:event.wicketType||null,batter:batters[seq%batters.length],bowler:bowlers[seq%bowlers.length]}});
   await prisma.match.update({where:{id:matchId},data:{currentSeq:seq,updatedAt:new Date()}});
   broadcastToMatch(matchId,{...ball,type:"ball",seq:ball.seq});

   void generateBallCommentary(ball).then(async(commentary)=>{
    await prisma.ball.update({where:{id:ball.id},data:{commentary}});
    broadcastToMatch(matchId,{type:"commentary",seq:ball.seq,commentary});
   }).catch(console.error);

   if(isLegal&&ballInLegalPosition===6) void scoreOverPredictions(matchId,innings,overNum).catch(console.error);

   const updatedLegalCount=legalCount+(isLegal?1:0);
   const wickets=await prisma.ball.count({where:{matchId,innings,isWicket:true}});
   const key=`${matchId}:${innings}`;
   if(!summaryRequested.has(key)&&(updatedLegalCount>=120||wickets>=10)){
    summaryRequested.add(key);
    void generateInningsSummary(matchId,innings).then(highlights=>{
     broadcastToMatch(matchId,{type:"innings_summary",innings,highlights});
    }).catch(console.error);
   }
  }catch(error){console.error("Simulator error",error)}
 };
 timer=setInterval(tick,3000);
 void tick();
 return ()=>timer&&clearInterval(timer);
}
