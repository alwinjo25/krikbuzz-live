export type BallCommentaryInput = {
  runsOffBat:number; extras:number; extraType:string; isWicket:boolean; wicketType?:string|null;
  batter:string; bowler:string; overNum:number; ballInOver:number;
};

const blocklist = [/\b(fuck|shit|bitch|asshole|cunt|idiot|stupid|hate|nigger|retard)\b/i];

async function callLlm(system:string, prompt:string, temperature=0):Promise<string|null>{
  const geminiKey=process.env.GEMINI_API_KEY;
  const groqKey=process.env.GROQ_API_KEY;
  try{
    if(groqKey){
      const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+groqKey},body:JSON.stringify({model:"llama-3.1-8b-instant",temperature,messages:[{role:"system",content:system},{role:"user",content:prompt}]})});
      if(r.ok){const j:any=await r.json(); return j.choices?.[0]?.message?.content?.trim()||null;}
    }
    if(geminiKey){
      const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiKey}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({systemInstruction:{parts:[{text:system}]},generationConfig:{temperature},contents:[{parts:[{text:prompt}]}]})});
      if(r.ok){const j:any=await r.json(); return j.candidates?.[0]?.content?.parts?.[0]?.text?.trim()||null;}
    }
  }catch(error){console.error("AI provider error",error)}
  return null;
}

export async function generateBallCommentary(ball:BallCommentaryInput):Promise<string>{
  const data=JSON.stringify(ball);
  const ai=await callLlm("Write exactly one short energetic cricket commentary line. Use only the supplied ball JSON. Do not invent facts.",data,0.7);
  if(ai) return ai;
  if(ball.isWicket) return `Wicket! ${ball.batter} is out, bowled by ${ball.bowler}.`;
  if(ball.extraType!=="NONE") return `${ball.extraType.replace("_"," ").toLowerCase()}! ${ball.extras} extra(s) from ${ball.bowler}.`;
  if(ball.runsOffBat===6) return `Six! ${ball.batter} launches it over the rope.`;
  if(ball.runsOffBat===4) return `Four! ${ball.batter} finds the boundary.`;
  if(ball.runsOffBat===0) return `Dot ball by ${ball.bowler} to ${ball.batter}.`;
  return `${ball.runsOffBat} run${ball.runsOffBat===1?"":"s"} for ${ball.batter} off ${ball.bowler}.`;
}

export async function moderateChatMessage(text:string):Promise<{allowed:boolean;reason?:string}>{
  if(blocklist.some(rx=>rx.test(text))) return {allowed:false,reason:"Severe or abusive language"};
  if(!process.env.GEMINI_API_KEY&&!process.env.GROQ_API_KEY) return {allowed:true};
  const result=await callLlm("Moderate chat for abuse, hate speech, harassment, or severe profanity. Reply exactly ALLOWED or BLOCKED: reason.",text,0);
  if(!result) return {allowed:true};
  if(/^BLOCKED/i.test(result)) return {allowed:false,reason:result.replace(/^BLOCKED:?\s*/i,"Harassment or abusive language")};
  return {allowed:true};
}

export async function askMatchQuestion(question:string,statsSnapshot:unknown):Promise<string>{
  const system="Answer ONLY using the JSON match stats provided. Do not invent, estimate, or extrapolate any number. If the question cannot be answered from the JSON, reply: 'I cannot answer that from the current match data.'";
  const prompt=`QUESTION: ${question}\nJSON MATCH STATS:\n${JSON.stringify(statsSnapshot)}`;
  const answer=await callLlm(system,prompt,0);
  return answer||"I cannot answer that from the current match data.";
}

export async function generateInningsSummary(matchId:string,innings:number):Promise<string[]>{
 const { PrismaClient }=await import("@prisma/client");
 const prisma=new PrismaClient();
 try{
  const balls=await prisma.ball.findMany({where:{matchId,innings},orderBy:{seq:"asc"}});
  const runs=balls.reduce((sum,b)=>sum+b.totalRuns,0);
  const wickets=balls.filter(b=>b.isWicket).length;
  const legal=balls.filter(b=>b.isLegal).length;
  const batters=new Map<string,{runs:number;balls:number;sixes:number;fours:number}>();
  for(const b of balls){
   const s=batters.get(b.batter)||{runs:0,balls:0,sixes:0,fours:0};
   s.runs+=b.runsOffBat;s.balls+=b.isLegal?1:0;if(b.runsOffBat===6)s.sixes++;if(b.runsOffBat===4)s.fours++;
   batters.set(b.batter,s);
  }
  const top=[...batters.entries()].sort((a,b)=>b[1].runs-a[1].runs)[0];
  const fours=balls.filter(b=>b.runsOffBat===4).length;
  const sixes=balls.filter(b=>b.runsOffBat===6).length;
  const overs=`${Math.floor(legal/6)}.${legal%6}`;
  const snapshot={innings,runs,wickets,legalBalls:legal,overs,topScorer:top?[{name:top[0],runs:top[1].runs,balls:top[1].balls,fours:top[1].fours,sixes:top[1].sixes}]:[],fours,sixes,last10Balls:balls.slice(-10).map(b=>({runsOffBat:b.runsOffBat,extras:b.extras,totalRuns:b.totalRuns,isWicket:b.isWicket,wicketType:b.wicketType,batter:b.batter,bowler:b.bowler}))};
  const system="Return exactly 3 concise cricket highlights. Use only the supplied innings JSON. Do not invent, estimate, or extrapolate numbers. Put one highlight per line.";
  const answer=await callLlm(system,JSON.stringify(snapshot),0);
  const lines=answer?.split(/\n+/).map(x=>x.replace(/^[-*]\s*/,"").trim()).filter(Boolean).slice(0,3)||[];
  if(lines.length===3)return lines;
  return [`${top?.[0]||"No batter"} led the innings with ${top?.[1].runs||0} runs.`,`The innings total was ${runs} for ${wickets} wickets from ${overs} overs.`,`The innings contained ${fours} fours and ${sixes} sixes.`];
 }finally{await prisma.$disconnect()}
}
