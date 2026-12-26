const LR=require('../engine.js'),fs=require('fs'),assert=require('assert');
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const v0=LR.vehicle(0);
// règles
const exp=[[0,1,10,'lift'],[0,1,8,'ok'],[0,1,13,'danger'],[1,0,10,'danger'],[1,1,10,'lift'],[2,1,10,'ok'],[2,1,11,'lift'],[3,1,10,'danger'],[3,1,7,'ok'],[4,1,11,'ok'],[4,1,12,'danger']];
for(const[m,l,h,r]of exp)assert.equal(LR.risk(h,LR.vehicle(m,l)),r,`${m} ${h}`);
console.log('règles OK',exp.length);
for(const[f,la,lo,km]of[['lr-teich10',44.6337,-1.0236,10],['lr-bdx5',44.8378,-0.5792,5]]){
 const j=JSON.parse(fs.readFileSync(f+'.json'));let t=Date.now();const z=LR.parseRoads(j,LR.bboxOf(la,lo,km));const tp=Date.now()-t;
 const js=JSON.stringify(z);t=Date.now();const net=LR.load(JSON.parse(js));const tl=Date.now()-t;
 const us=net.edges.map((_,k)=>k).filter(net.usable);
 console.log(f,'voies',net.edges.length,'utilisables',us.length,'ralentisseurs',net.B.length,'interdictions',z.r.length,'Mo',(js.length/1e6).toFixed(2),'parse',tp,'load',tl);
 const calm=j.elements.filter(e=>e.type==='node'&&/^(hump|table|cushion|bump|yes)$/.test(e.tags?.traffic_calming||''));
 console.log('  points OSM',calm.length,'types',[0,1,2,3].map(k=>net.B.filter(b=>b.t===k).length).join('/'));
 let ok=0,no=0,pass=0,miss=0,ms=0,mx=0,avoidable=0,better=0,badow=0,badturn=0,gap=0,worse=0;
 for(let i=0;i<400;i++){const a=us[Math.floor(rnd()*us.length)],b=us[Math.floor(rnd()*us.length)];const F={k:a,s:rnd()*net.edges[a].L},T={k:b,s:rnd()*net.edges[b].L};
  const v=LR.vehicle(i%5,1),mode=['danger','lift','strict'][i%3];
  const t0=performance.now();const r=LR.route(net,F,T,{mode:'low',avoid:mode,v,meas:{}});const dt=performance.now()-t0;ms+=dt;mx=Math.max(mx,dt);
  const s=LR.route(net,F,T,{mode:'std',avoid:mode,v,meas:{}});
  if(!r){no++;continue}ok++;
  if(r.c.danger<s.c.danger)better++;if(r.c.danger>s.c.danger)worse++;
  // sens uniques, continuité, interdictions
  r.seq.forEach((d,q)=>{if(!net.open(d))badow++;if(q&&net.head(r.seq[q-1])!==net.tail(d))gap++;if(q&&!net.allowed(r.seq[q-1],d))badturn++});
  for(let q=1;q<r.pts.length;q++)if(Math.hypot(r.pts[q][0]-r.pts[q-1][0],r.pts[q][1]-r.pts[q-1][1])>4000)gap++;
  // géométrie : tout ralentisseur dont le point est SUR le tracé doit être annoncé
  const an=new Set(r.ev.map(e=>e.bi));net.B.forEach((x,bi)=>{const q=LR.project(r.pts,x.x,x.y);if(q.d<.6&&q.s>1&&q.s<r.L-1){pass++;if(!an.has(bi)){miss++;if(miss<4)console.log('   oublié',x.id,q.s,r.L,x.on.map(o=>net.edges[o[0]].name+':'+net.usable(o[0])))}}});
  // position annoncée juste
  r.ev.forEach(e=>{const p=LR.posAt(r,e.dist),b=net.B[e.bi];const dd=b.id[0]==='w'?Math.min(...b.on.map(o=>LR.project(net.edges[o[0]].pts,p.x,p.y).d)):Math.hypot(p.x-b.x,p.y-b.y);if(dd>30){gap+=1000;console.log('  écart',b.id,dd,b.on.length)}});
 }
 console.log('  trajets',ok,'sans issue',no,'passages',pass,'oubliés',miss,'| sens interdits',badow,'virages interdits',badturn,'trous',gap,'| contacts évités',better,'pire',worse,'| ms moy',(ms/400).toFixed(0),'max',mx.toFixed(0));
 assert(miss===0&&badow===0&&badturn===0&&gap===0);
}
