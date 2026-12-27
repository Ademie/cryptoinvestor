// Daily candles from Gate.io for every coin that was ever in those rankings
import fs from "node:fs";
process.chdir(new URL("./data/", import.meta.url).pathname); fs.mkdirSync("k", { recursive: true });
const syms=JSON.parse(fs.readFileSync("syms.json")); const DAY=86400; const now=Math.floor(Date.now()/1000/DAY)*DAY;
const jobs=[]; for(const s of syms) for(let a=1514764800;a<now;a+=900*DAY) jobs.push([s,a,Math.min(a+899*DAY,now-DAY)]);
const res={}; let i=0,err=0;
async function w(){ while(i<jobs.length){ const [s,a,b]=jobs[i++]; for(let t=0;t<4;t++){ try{ const r=await fetch(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${encodeURIComponent(s)}_USDT&interval=1d&from=${a}&to=${b}`,{signal:AbortSignal.timeout(15000)}); if(r.status===400||r.status===404) break; if(!r.ok) throw 0; const j=await r.json(); (res[s]??=[]).push(...j.map(x=>[+x[0]*1000,+x[5],+x[3],+x[4],+x[2],+x[1]])); break;}catch{ if(t===3) err++; await new Promise(r=>setTimeout(r,500*(t+1))); } } } }
await Promise.all(Array.from({length:16},w));
for(const s in res){ const m=new Map(res[s].map(x=>[x[0],x])); fs.writeFileSync(`k/${s}.json`,JSON.stringify([...m.values()].sort((x,y)=>x[0]-y[0]))); }
console.log("symbols",syms.length,"with data",Object.values(res).filter(x=>x.length).length,"failed requests",err);

// Ticker problems found by looking for impossible one-day jumps
const cut=(s,d,as)=>{ const b=JSON.parse(fs.readFileSync(`k/${s}.json`)), t=Date.parse(d); if(as){ fs.writeFileSync(`k/${as}.json`,JSON.stringify(b.filter(x=>x[0]>=t))); fs.writeFileSync(`k/${s}.json`,JSON.stringify(b.filter(x=>x[0]<t))); } else fs.writeFileSync(`k/${s}.json`,JSON.stringify(b.filter(x=>x[0]>=t))); };
cut("BTT","2021-12-17","BTTNEW"); // 1 old BTT became 1000 new
cut("LUNA","2022-05-28","LUNA2"); // the new LUNA is a different coin from the collapsed one
cut("STX","2021-01-15"); cut("APT","2022-10-19"); // earlier prices belong to something else
fs.writeFileSync("fng.json",await (await fetch("https://api.alternative.me/fng/?limit=0")).text());
