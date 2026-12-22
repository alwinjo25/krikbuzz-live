import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

const API=(import.meta.env.VITE_API_URL||window.location.origin).replace(/\/$/,"");
const WS_BASE=(import.meta.env.VITE_WS_URL||(window.location.protocol==="https:"?"wss:":"ws:")+"//"+window.location.host+"/ws").replace(/\/$/,"");

type User={id:string;email:string;name:string;role:"FAN"|"ADMIN"};
type Ball={id?:string;seq:number;innings:number;overNum:number;ballInOver:number;isLegal:boolean;runsOffBat:number;extras:number;extraType:string;totalRuns:number;isWicket:boolean;wicketType?:string|null;batter:string;bowler:string;commentary?:string|null};
type Chat={id:string;userName:string;text:string;createdAt:string};
type Leaderboard={userId:string;name:string;points:number};

function App(){
 const [user,setUser]=useState<User|null>(()=>JSON.parse(localStorage.getItem("kb_user")||"null"));
 const [token,setToken]=useState(()=>localStorage.getItem("kb_token")||"");
 const [authOpen,setAuthOpen]=useState(false); const [tab,setTab]=useState("live");
 const [balls,setBalls]=useState<Ball[]>([]); const [chat,setChat]=useState<Chat[]>([]); const [leaderboard,setLeaderboard]=useState<Leaderboard[]>([]);
 const [runs,setRuns]=useState(0); const [wickets,setWickets]=useState(0); const [overs,setOvers]=useState("0.0"); const [runRate,setRunRate]=useState(0);
 const [status,setStatus]=useState<"LIVE"|"RECONNECTING"|"OFFLINE">("OFFLINE");
 const [browserOnline,setBrowserOnline]=useState(()=>navigator.onLine);
 const [loading,setLoading]=useState(true); const [alert,setAlert]=useState("");
 const [lastSeq,setLastSeq]=useState(()=>Number(localStorage.getItem("kb_lastSeq_demo")||0));
 const socketRef=useRef<WebSocket|null>(null); const reconnectRef=useRef(0);

 const authHeaders=():HeadersInit=>token?{"Authorization":`Bearer ${token}`,"Content-Type":"application/json"}:{"Content-Type":"application/json"};

 useEffect(()=>{localStorage.setItem("kb_lastSeq_demo",String(lastSeq))},[lastSeq]);

 useEffect(()=>{
  const update=()=>setBrowserOnline(navigator.onLine);
  window.addEventListener("online",update);
  window.addEventListener("offline",update);
  return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update)};
 },[]);

 useEffect(()=>{
  let cancelled=false;
  (async()=>{
   const [matchResult,ballResult,leaderResult]=await Promise.allSettled([
    fetch(`${API}/api/matches`),
    fetch(`${API}/api/matches/demo/balls?since=0`),
    fetch(`${API}/api/matches/demo/leaderboard`)
   ]);
   if(cancelled)return;
   if(matchResult.status!=="fulfilled"||!matchResult.value.ok){
    setAlert("Unable to load the cached match scorecard.");
   }else{
    const matches=await matchResult.value.json();
    const match=matches.find((m:any)=>m.id==="demo");
    if(match){setRuns(match.runs||0);setWickets(match.wickets||0);setOvers(match.overs||"0.0");setRunRate(match.runRate||0)}
   }
   if(ballResult.status==="fulfilled"&&ballResult.value.ok){
    const ballData=await ballResult.value.json();
    setBalls(ballData.balls||[]);
    if(ballData.balls?.length){const seq=ballData.balls.at(-1).seq;setLastSeq(s=>Math.max(s,seq))}
   }
   if(leaderResult.status==="fulfilled"&&leaderResult.value.ok){
    const leaderData=await leaderResult.value.json();setLeaderboard(leaderData.leaderboard||[]);
   }
  })().catch((e:any)=>setAlert(e.message||"Could not load match"))
  .finally(()=>{if(!cancelled)setLoading(false)});
  return()=>{cancelled=true}
 },[]);

 useEffect(()=>{
  let stopped=false; let reconnectTimer=0;
  const connect=()=>{
   if(stopped)return;
   const seq=Number(localStorage.getItem("kb_lastSeq_demo")||0);
   setStatus(reconnectRef.current?"RECONNECTING":"LIVE");
   const socket=new WebSocket(`${WS_BASE}?matchId=demo&since=${seq}`); socketRef.current=socket;
   socket.onopen=()=>{reconnectRef.current=0;setStatus("LIVE")};
   socket.onclose=()=>{
    if(stopped)return; setStatus("RECONNECTING");
    reconnectRef.current=Math.min(reconnectRef.current+1,6);
    reconnectTimer=window.setTimeout(connect,Math.min(1000*2**reconnectRef.current,30000));
   };
   socket.onerror=()=>setStatus("OFFLINE");
   socket.onmessage=(event)=>{
    try{const frame=JSON.parse(event.data);
     if(frame.type=== "ball"){
      setBalls(current=>current.some(b=>b.seq===frame.seq)?current:[...current,frame].sort((a,b)=>a.seq-b.seq));
      setLastSeq(s=>Math.max(s,frame.seq));
     }
     if(frame.type=== "commentary")setBalls(current=>current.map(b=>b.seq===frame.seq?{...b,commentary:frame.commentary}:b));
     if(frame.type=== "leaderboard")setLeaderboard(frame.leaderboard||[]);
     if(frame.type=== "chat")setChat(current=>current.some(m=>m.id===frame.message.id)?current:[...current,frame.message]);
    }catch{}
   };
  };
  connect();
  return()=>{stopped=true;clearTimeout(reconnectTimer);socketRef.current?.close()};
 },[]);

 useEffect(()=>{
  let legal=0,runs=0,wickets=0;
  for(const b of balls){runs+=b.totalRuns||0;if(b.isWicket)wickets++;if(b.isLegal)legal++}
  setRuns(runs);setWickets(wickets);setOvers(`${Math.floor(legal/6)}.${legal%6}`);setRunRate(legal?Number((runs/(legal/6)).toFixed(2)):0);
 },[balls]);

 const logout=()=>{localStorage.removeItem("kb_token");localStorage.removeItem("kb_user");setToken("");setUser(null)};
 const simulate=async()=>{try{const r=await fetch(`${API}/api/matches/demo/simulate`,{method:"POST",headers:authHeaders()});if(!r.ok)throw new Error(r.status===403?"Admin access required":"Could not simulate ball")}catch(e:any){setAlert(e.message)}};

 return <div className="min-h-screen pb-24">
  <header className="sticky top-0 z-40 border-b border-white/10 bg-ink/95 backdrop-blur">
   <div className="mx-auto max-w-5xl px-3 py-3">
    <div className="mb-3 flex items-center justify-between">
     <div><div className="text-[10px] font-bold uppercase tracking-[.28em] text-lime">Krikbuzz</div><h1 className="text-lg font-black">Live Match Centre</h1></div>
     <div className="flex items-center gap-2">
      <span role="status" aria-live="polite" className={`rounded-full px-2 py-1 text-[10px] font-black ${status=== "LIVE"?"bg-lime text-black":status=== "RECONNECTING"?"bg-amber-400 text-black":"bg-red-500 text-white"}`}>{status}</span>
      {user?<button onClick={logout} className="rounded-lg border border-white/10 px-3 py-2 text-xs">{user.name} · Logout</button>:<button onClick={()=>setAuthOpen(true)} className="rounded-lg bg-lime px-3 py-2 text-xs font-black text-black">Sign in</button>}
     </div>
    </div>
    <div className="grid grid-cols-[1fr_auto] items-end rounded-xl border border-white/10 bg-panel p-3">
     <div><p className="text-xs text-white/60">India vs Australia</p><p className="text-3xl font-black tracking-tight"><span>{runs}</span><span className="text-white/50">/{wickets}</span></p></div>
     <div className="text-right"><p className="text-sm font-bold">OVR <span className="text-lime">{overs}</span></p><p className="text-xs text-white/60">RR {runRate}</p></div>
    </div>
    {user?.role=== "ADMIN"&&<button onClick={simulate} className="mt-2 w-full rounded-lg border border-lime/40 py-2 text-sm font-bold text-lime">Simulate Ball</button>}
   </div>
  </header>

  {(!browserOnline||status=== "OFFLINE")&&<div role="status" aria-live="polite" className="mx-auto max-w-5xl px-3 pt-3"><p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-center text-xs font-bold text-amber-200">Offline — showing last cached score</p></div>}

  {alert&&<div role="alert" className="mx-auto mt-3 max-w-5xl rounded-lg border border-red-400/30 bg-red-950 px-3 py-2 text-sm text-red-200" aria-live="assertive">{alert}<button aria-label="Dismiss alert" className="float-right" onClick={()=>setAlert("")}>×</button></div>}

  <nav role="tablist" aria-label="Match sections" className="sticky top-[148px] z-30 mx-auto grid max-w-5xl grid-cols-4 border-b border-white/10 bg-ink/95 px-2 backdrop-blur">
   {[["live","Live Feed"],["predict","Predict"],["chat","Fan Chat"],["ask","Ask"]].map(([id,label])=><button role="tab" aria-selected={tab===id} key={id} onClick={()=>setTab(id)} className={`border-b-2 py-3 text-xs font-bold ${tab===id?"border-lime text-lime":"border-transparent text-white/60"}`}>{label}</button>)}
  </nav>

  <main className="mx-auto max-w-5xl p-3" aria-live="polite">
   {tab=== "live"&&<LiveFeed balls={balls} loading={loading}/>} 
   {tab=== "predict"&&<PredictPanel user={user} leaderboard={leaderboard} token={token} onAlert={setAlert}/>} 
   {tab=== "chat"&&<ChatPanel user={user} chat={chat} setChat={setChat} token={token} openAuth={()=>setAuthOpen(true)} onAlert={setAlert}/>} 
   {tab=== "ask"&&<AskPanel/>}
  </main>
  {authOpen&&<AuthModal close={()=>setAuthOpen(false)} onAuth={(u,t)=>{setUser(u);setToken(t);localStorage.setItem("kb_user",JSON.stringify(u));localStorage.setItem("kb_token",t);setAuthOpen(false)}}/>}
 </div>
}

function LiveFeed({balls,loading}:{balls:Ball[];loading:boolean}){
 if(loading)return <div className="space-y-3" aria-label="Loading live feed"><div className="skeleton h-24 rounded-xl"/><div className="skeleton h-24 rounded-xl"/></div>;
 if(!balls.length)return <Empty title="Waiting for the first ball" text="The live feed will update automatically."/>;
 return <div className="space-y-2">{[...balls].reverse().map(b=><article key={b.seq} className="rounded-xl border border-white/10 bg-panel p-3">
  <div className="flex items-start gap-3"><span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-black ${b.isWicket?"bg-red-500":b.runsOffBat===6?"bg-lime text-black":b.runsOffBat===4?"bg-cyan-400 text-black":"bg-white/10"}`}>{b.isWicket?"W":b.extraType=== "WIDE"?"WD":b.extraType=== "NO_BALL"?"NB":b.runsOffBat}</span>
  <div className="min-w-0 flex-1"><div className="flex justify-between text-xs text-white/60"><span>{b.overNum}.{b.ballInOver}</span><span>SEQ {b.seq}</span></div><p className="mt-1 font-bold">{b.batter} <span className="text-white/40">vs</span> {b.bowler}</p>
  <p className="mt-2 text-sm text-lime">{b.commentary||"Generating commentary..."}</p></div></div>
 </article>)}</div>
}

function PredictPanel({user,leaderboard,token,onAlert}:{user:User|null;leaderboard:Leaderboard[];token:string;onAlert:(s:string)=>void}){
 const [innings,setInnings]=useState(1); const [over,setOver]=useState(0); const [bucket,setBucket]=useState("0-5"); const [message,setMessage]=useState("");
 const submit=async(e:FormEvent)=>{e.preventDefault();
  if(!token){setMessage("Sign in to submit a prediction.");return}
  try{const r=await fetch(`${API}/api/matches/demo/predictions`,{method:"POST",headers:{"Authorization":`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({innings,over,bucket})});const data=await r.json();if(!r.ok){setMessage(r.status===409?(data.error||"Over locked or already predicted"):data.error||"Prediction failed");return}setMessage("Prediction confirmed!");onAlert("Prediction confirmed")}catch{setMessage("Network error")}
 };
 return <div className="grid gap-3 md:grid-cols-2">
  <section className="rounded-xl border border-white/10 bg-panel p-4"><h2 className="font-black">Next-over prediction</h2>
   {!user&&<p className="mt-2 rounded-lg bg-amber-400/10 p-2 text-xs text-amber-300">Sign in to predict.</p>}
   <form onSubmit={submit} className="mt-3 space-y-3"><label className="block text-xs text-white/60">Innings<select aria-label="Innings" value={innings} onChange={e=>setInnings(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-white/10 bg-ink p-3"><option value={1}>1</option><option value={2}>2</option></select></label>
   <label className="block text-xs text-white/60">Over number<input aria-label="Over number" type="number" min={0} value={over} onChange={e=>setOver(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-white/10 bg-ink p-3"/></label>
   <fieldset><legend className="mb-2 text-xs text-white/60">Runs in over</legend><div className="grid grid-cols-3 gap-2">{["0-5","6-10","11+"].map(v=><label key={v} className={`rounded-lg border p-3 text-center text-sm font-bold ${bucket===v?"border-lime bg-lime text-black":"border-white/10"}`}><input className="sr-only" type="radio" name="bucket" checked={bucket===v} onChange={()=>setBucket(v)}/>{v}</label>)}</div></fieldset>
   <button className="w-full rounded-lg bg-lime py-3 font-black text-black">Submit prediction</button>{message&&<p role="status" aria-live="polite" className="text-sm text-lime">{message}</p>}</form>
  </section>
  <section className="rounded-xl border border-white/10 bg-panel p-4"><h2 className="font-black">Leaderboard</h2>{leaderboard.length?<div className="mt-3 overflow-hidden rounded-lg"><table className="w-full text-sm"><thead className="text-left text-xs text-white/50"><tr><th className="p-2">Rank</th><th>Name</th><th className="text-right">Points</th></tr></thead><tbody>{leaderboard.map((p,i)=><tr key={p.userId} className="border-t border-white/5"><td className="p-2">#{i+1}</td><td className="p-2 font-bold">{p.name}</td><td className="p-2 text-right text-lime">{p.points}</td></tr>)}</tbody></table></div>:<Empty title="No scores yet" text="Predictions score at the end of each over."/>}</section>
 </div>
}

function ChatPanel({user,chat,setChat,token,openAuth,onAlert}:{user:User|null;chat:Chat[];setChat:(updater:(c:Chat[])=>Chat[])=>void;token:string;openAuth:()=>void;onAlert:(s:string)=>void}){
 const [text,setText]=useState(""); const [error,setError]=useState("");
 const submit=async(e:FormEvent)=>{e.preventDefault();if(!token){openAuth();return}setError("");try{const r=await fetch(`${API}/api/matches/demo/chat`,{method:"POST",headers:{"Authorization":`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({text})});const data=await r.json();if(!r.ok){setError(r.status===429?"Rate limit exceeded. Please wait 10 seconds.":r.status===422?(data.reason||"Message blocked by AI moderation."):data.error||"Could not send message");return}setChat(c=>c.some(m=>m.id===data.id)?c:[...c,data]);setText("")}catch{setError("Network error")}};
 return <section className="rounded-xl border border-white/10 bg-panel p-3"><h2 className="font-black">Fan Chat</h2>
  <div className="mt-3 max-h-[50vh] space-y-2 overflow-y-auto">{chat.length?chat.map(m=><div key={m.id} className="rounded-lg bg-ink p-3"><p className="text-xs font-bold text-lime">{m.userName}</p><p className="mt-1 text-sm">{m.text}</p></div>):<Empty title="No chat yet" text="Be the first fan to react."/>}</div>
  <form onSubmit={submit} className="mt-3 flex gap-2"><label htmlFor="chat-text" className="sr-only">Chat message</label><input id="chat-text" aria-label="Chat message" value={text} onChange={e=>setText(e.target.value)} placeholder={user?"Share your reaction...":"Sign in to chat"} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-ink px-3 py-3"/><button className="rounded-lg bg-lime px-4 font-black text-black">Send</button></form>{error&&<p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
 </section>
}

function AskPanel(){
 const [question,setQuestion]=useState(""); const [answer,setAnswer]=useState(""); const [loading,setLoading]=useState(false);
 const ask=async(q=question)=>{if(!q.trim())return;setLoading(true);setAnswer("");try{const r=await fetch(`${API}/api/matches/demo/ask`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question:q})});const data=await r.json();setAnswer(r.ok?data.answer:"Could not answer the question.")}catch{setAnswer("Network error")}finally{setLoading(false)}};
 const chips=["Who is the top scorer?","What is the current run rate?","How many wickets have fallen?"];
 return <section className="rounded-xl border border-white/10 bg-panel p-4"><h2 className="font-black">Ask the Match</h2><div className="mt-3 flex flex-wrap gap-2">{chips.map(q=><button key={q} onClick={()=>{setQuestion(q);void ask(q)}} className="rounded-full border border-lime/30 px-3 py-2 text-xs text-lime">{q}</button>)}</div>
  <form onSubmit={e=>{e.preventDefault();void ask()}} className="mt-4 flex gap-2"><label htmlFor="ask-question" className="sr-only">Ask a match question</label><input id="ask-question" aria-label="Ask a match question" value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask about this match..." className="min-w-0 flex-1 rounded-lg border border-white/10 bg-ink px-3 py-3"/><button className="rounded-lg bg-lime px-4 font-black text-black">Ask</button></form>
  <div role="status" aria-live="polite" className="mt-3 min-h-20 rounded-lg bg-ink p-4 text-sm">{loading?"Analyzing match data...":answer||"Answers will use only current match data."}</div>
 </section>
}

function AuthModal({close,onAuth}:{close:()=>void;onAuth:(u:User,t:string)=>void}){
 const [mode,setMode]=useState<"login"|"signup">("login"); const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [name,setName]=useState(""); const [error,setError]=useState("");
 const submit=async(e:FormEvent)=>{e.preventDefault();setError("");try{const r=await fetch(`${API}/api/auth/${mode}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(mode=== "signup"?{email,password,name}:{email,password})});const data=await r.json();if(!r.ok){setError(data.error||"Authentication failed");return}onAuth(data.user,data.token)}catch{setError("Network error")}};
 return <div role="dialog" aria-modal="true" aria-labelledby="auth-title" className="fixed inset-0 z-50 grid place-items-end bg-black/70 p-0 md:place-items-center md:p-4" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-panel p-5 md:rounded-2xl"><div className="flex justify-between"><h2 id="auth-title" className="text-xl font-black">{mode=== "login"?"Welcome back":"Create account"}</h2><button aria-label="Close authentication" onClick={close}>×</button></div>
  <div className="mt-4 grid grid-cols-2 gap-2"><button onClick={()=>{setEmail("fan@krikbuzz.live");setPassword("Fan@123")}} className="rounded-lg border border-white/10 p-2 text-xs">Fill Fan</button><button onClick={()=>{setEmail("admin@krikbuzz.live");setPassword("Admin@123")}} className="rounded-lg border border-white/10 p-2 text-xs">Fill Admin</button></div>
  <form onSubmit={submit} className="mt-4 space-y-3">{mode=== "signup"&&<input aria-label="Name" value={name} onChange={e=>setName(e.target.value)} placeholder="Name" className="w-full rounded-lg border border-white/10 bg-ink p-3"/>}<input aria-label="Email" type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" className="w-full rounded-lg border border-white/10 bg-ink p-3"/><input aria-label="Password" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" className="w-full rounded-lg border border-white/10 bg-ink p-3"/> <button className="w-full rounded-lg bg-lime py-3 font-black text-black">{mode=== "login"?"Log in":"Sign up"}</button></form>
  {error&&<p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}<button className="mt-4 text-sm text-lime" onClick={()=>setMode(mode=== "login"?"signup":"login")}>{mode=== "login"?"Create an account":"Already have an account?"}</button>
 </div></div>
}

function Empty({title,text}:{title:string;text:string}){return <div className="rounded-xl border border-dashed border-white/10 py-10 text-center"><p className="font-bold">{title}</p><p className="mt-1 text-sm text-white/50">{text}</p></div>}

export default App;
