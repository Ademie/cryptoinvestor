// Runs the app's real buy-zone rules on the 1st of every month since 2020, using only
// data known on that day, and measures what happened next.
import fs from "node:fs";
import { analyseAccumulation } from "../js/accumulation.js";
process.chdir(new URL("./data/", import.meta.url).pathname);
const DAY=864e5, snaps=JSON.parse(fs.readFileSync("snaps.json")), sd=Object.keys(snaps).sort();
const iso=t=>new Date(t).toISOString().slice(0,10), T=s=>Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8));
const K={}; const load=s=>{ if(K[s]===undefined){ const f=`k/${s}.json`; const b=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)).map(x=>({t:x[0],o:x[1],h:x[2],l:x[3],c:x[4],v:x[5]})):null; K[s]=b&&b.length?{b,ix:new Map(b.map((x,i)=>[x.t,i]))}:null;} return K[s]; };
const SUCC={MATIC:["POL",1],FTM:["S",1],EOS:["A",1],MKR:["SKY",24000],RNDR:["RENDER",1],TON:["GRAM",1],BTT:["BTTNEW",1000],LUNA:["LUNC",1],MIOTA:["IOTA",1]};
const TICK={MIOTA:"IOTA",BCHSV:"BSV"};
function px(s,t){ const k=load(s); if(!k) return null; const last=k.b.at(-1); if(t<=last.t+0){ for(let d=0;d<4;d++){const i=k.ix.get(t-d*DAY); if(i!==undefined) return {p:k.b[i].c};} return null;} const u=SUCC[s]; if(u){ const q=px(u[0],t); if(q) return {p:q.p*u[1]}; } return t-last.t<=4*DAY?{p:last.c}:{p:last.c,dead:true}; }
const now=load("BTC").b.at(-1).t; const COST=0.003;
const months=[]; for(let y=2020,m=0; Date.UTC(y,m,1)<=now-90*DAY; m++) months.push(Date.UTC(y,m,1));
const rows=[]; const un={};
for(const t of months){
  const day=sd.filter(d=>T(d)<=t).at(-1); 
  for(const c of snaps[day]){
    const cd=T(day); let s=TICK[c.sym]??c.sym; for(const alt of [{BTT:"BTTNEW",BTTC:"BTTNEW",LUNA:"LUNA2"}[s]]) if(alt){const q=px(s,cd); if(!q||q.dead||Math.abs(q.p/c.price-1)>0.2) s=alt;} const k=load(s); const chk=k&&px(s,cd);
    if(!k||!chk||chk.dead||Math.abs(chk.p/c.price-1)>0.2){ (un[c.name]??=[]).push(iso(t).slice(0,7)); rows.push({t,name:c.name,na:true,sym:s}); continue; }
    const i=k.ix.get(t-DAY); const e=k.ix.get(t); if(i===undefined||e===undefined||i<119){ rows.push({t,name:c.name,na:true,sym:s}); continue; }
    const hist=k.b.slice(0,i+1), bars=hist.slice(-1000); let ah=hist[0],al=hist[0]; for(const b of hist){ if(b.h>ah.h) ah=b; if(b.l<al.l) al=b; }
    // earlier highs known from past CMC snapshots, before this exchange listed it
    let ath=ah.h,ad=ah.t; for(const d of sd) if(T(d)<=t){ const q=snaps[d].find(x=>x.id===c.id); if(q&&q.price>ath){ath=q.price;ad=T(d);} }
    const r=analyseAccumulation({ath,ath_date:iso(ad),atl_date:iso(al.t),market_cap_rank:c.rank},bars);
    const entry=k.b[e].o; const f={}; for(const h of [90,180,365]) if(t+h*DAY<=now){ const q=px(s,t+h*DAY); if(q) f[h]=q.p*(1-COST)/(entry*(1+COST))-1, q.dead&&(f.dead=true); }
    const n=px(s,now); rows.push({t,name:c.name,sym:s,rank:c.rank,sig:r.signal,score:r.score,ath,entry,f,now:n?n.p/entry-1:null,deadNow:!!n?.dead});
  }
}
fs.writeFileSync("rows.json",JSON.stringify(rows));
const ok=rows.filter(r=>!r.na); console.log("tests",rows.length,"testable",ok.length,(100*ok.length/rows.length).toFixed(0)+"%","buy",ok.filter(r=>r.sig=="buy").length,"months with buys",new Set(ok.filter(r=>r.sig=="buy").map(r=>r.t)).size,"of",months.length);
console.log("most-missed:",Object.entries(un).sort((a,b)=>b[1].length-a[1].length).slice(0,25).map(([n,v])=>n+":"+v.length).join(", "));
const med=a=>{a=[...a].sort((x,y)=>x-y);return a.length?(a.length%2?a[a.length>>1]:(a[a.length/2-1]+a[a.length/2])/2):NaN}, avg=a=>a.reduce((x,y)=>x+y,0)/a.length, P=x=>(100*x).toFixed(0)+"%";
const btc=(t,h)=>ok.find(r=>r.t==t&&r.sym=="BTC")?.f[h];
for(const h of [90,180,365]){ console.log("\n== "+h+" days");
 for(const g of ["buy","watch","avoid","ALL"]){ const R=ok.filter(r=>r.sym!="BTC"&&r.f[h]!==undefined&&(g=="ALL"||r.sig==g)); if(!R.length) continue; 
  const bt=[...new Set(R.map(r=>r.t))]; const pm=bt.map(t=>avg(R.filter(r=>r.t==t).map(r=>r.f[h]))), bm=bt.map(t=>btc(t,h)); const um=bt.map(t=>avg(ok.filter(r=>r.t==t&&r.sym!="BTC"&&r.f[h]!==undefined).map(r=>r.f[h])));
  console.log(g.padEnd(6),"n",R.length,"| coin median",P(med(R.map(r=>r.f[h]))),"mean",P(avg(R.map(r=>r.f[h]))),"beat BTC",P(avg(R.map(r=>+(r.f[h]>btc(r.t,h))))),"| monthly basket mean",P(avg(pm)),"median",P(med(pm)),"BTC mean",P(avg(bm)),"median",P(med(bm)),"all-coins mean",P(avg(um)),"| months basket>BTC",P(avg(pm.map((x,i)=>+(x>bm[i])))),"basket>all",P(avg(pm.map((x,i)=>+(x>um[i])))), "months",bt.length);
 }}
console.log("\nBy year of signal (180d): year | n buys | basket | BTC | all coins");
for(let y=2020;y<=2026;y++){ const B=ok.filter(r=>r.sig=="buy"&&r.sym!="BTC"&&r.f[180]!==undefined&&new Date(r.t).getUTCFullYear()==y); if(!B.length){console.log(y,"none");continue;} const ts=[...new Set(B.map(r=>r.t))]; console.log(y,B.length,P(avg(ts.map(t=>avg(B.filter(r=>r.t==t).map(r=>r.f[180]))))),P(avg(ts.map(t=>btc(t,180)))),P(avg(ts.map(t=>avg(ok.filter(r=>r.t==t&&r.sym!="BTC"&&r.f[180]!==undefined).map(r=>r.f[180])))))); }
// DCA: $100 each month a signal exists
const val=(end)=>{ const ts=[...new Set(ok.filter(r=>r.sig=="buy"&&r.sym!="BTC"&&r.t<end).map(r=>r.t))]; let a=0,b=0,u=0; const g=(L)=>avg(L.map(r=>{const q=px(r.sym,end);return q?q.p*(1-COST)/(r.entry*(1+COST)):0})); for(const t of ts){ const X=ok.filter(r=>r.t==t); a+=100*g(X.filter(r=>r.sig=="buy"&&r.sym!="BTC")); b+=100*g(X.filter(r=>r.sym=="BTC")); u+=100*g(X.filter(r=>r.sym!="BTC")); } const c=ts.length*100; return `${iso(end)} put in $${c}: buy zone ${(a/c).toFixed(2)}x, BTC ${(b/c).toFixed(2)}x, all coins ${(u/c).toFixed(2)}x`; };
console.log("\nDCA $100/month whenever a buy-zone coin exists"); for(const d of ["20210501","20211110","20221201","20240314","20241206","20251006"]) console.log(val(T(d))); console.log(val(now));
