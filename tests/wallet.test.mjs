import { buildPositions, readTx } from "../js/wallet.js"; import assert from "node:assert";
const U="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; let n=0; const tx=(t,d)=>({t,slot:t,n:0,d}); const run=(txs,w=["A"],price=async()=>2)=>buildPositions({txs:Object.fromEntries(txs.map(x=>["s"+n++,x]))},w,{X:{price:3},Y:{price:1}},price,async()=>100); const near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} != ${b}`);
// two buys (100 X for 1 SOL = $100, then 100 X for $300 USDC), sell half for $400
let r=await run([tx(1,{A:{sol:-1,fee:0,tok:{X:100},acc:{}}}),tx(2,{A:{sol:0,tok:{X:100,[U]:-300},acc:{}}}),tx(3,{A:{sol:4,tok:{X:-100},acc:{}}})]); let x=r.pos.X; near(x.qty,100); near(x.cost,200); near(x.realised,200); assert.equal(x.events.length,3);
// received tokens start at market price; a send isn't a sale
r=await run([tx(1,{A:{sol:-.000005,fee:.000005,tok:{X:10},acc:{}}}),tx(2,{A:{sol:-.000005,fee:.000005,tok:{X:-5},acc:{}}})]); near(r.pos.X.cost,10); near(r.pos.X.realised,0); assert.deepEqual(r.pos.X.events.map(e=>e.type),["received","sent"]);
// moving between two of my wallets changes nothing
r=await run([tx(1,{A:{sol:-1,tok:{X:100},acc:{}}}),tx(2,{A:{sol:-.000005,fee:.000005,tok:{X:-100},acc:{}},B:{sol:0,tok:{X:100},acc:{}}})],["A","B"]); near(r.pos.X.qty,100); near(r.pos.X.cost,100); assert.equal(r.pos.X.events.length,1);
// swap X for Y at market price 2
r=await run([tx(1,{A:{sol:-1,tok:{X:100},acc:{}}}),tx(2,{A:{sol:-.0001,fee:.0001,tok:{X:-100,Y:50},acc:{}}})]); near(r.pos.X.realised,100); near(r.pos.Y.cost,200.01);
// held before tracking, then a missing transaction
r=await run([tx(1,{A:{sol:-1,tok:{X:50},acc:{k:["X",20,70]}}}),tx(2,{A:{sol:1,tok:{X:-10},acc:{k:["X",90,80]}}})]); assert.equal(r.gaps,1); near(r.pos.X.qty,80); assert.deepEqual(r.pos.X.events.map(e=>e.type),["held","buy","received","sell"]);
// account deposit isn't a cost: wallet -1.00204, its new token account +0.00204
const keys=["A","acc"].map(pubkey=>({pubkey})); const d=readTx({transaction:{message:{accountKeys:keys}},meta:{fee:5000,preBalances:[2e9,0],postBalances:[2e9-1e9-2039280-5000,2039280],preTokenBalances:[],postTokenBalances:[{accountIndex:1,mint:"X",owner:"A",uiTokenAmount:{amount:"500",decimals:2}}]}},new Set(["A"])); near(d.A.sol,-1.000005); near(d.A.tok.X,5);
console.log("all calculation checks passed");
