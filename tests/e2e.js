const {chromium}=require('/opt/npm-tools/node_modules/playwright'),http=require('http'),fs=require('fs'),path=require('path');
const LR=require('../engine.js');const ROOT=require('path').join(__dirname,'..');
const MT={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
const srv=http.createServer((q,s)=>{let p=new URL(q.url,'http://x').pathname.replace('/LowRoute','');if(p==='/'||!p)p='/index.html';const f=ROOT+p;if(!fs.existsSync(f)){s.writeHead(404);return s.end()}s.writeHead(200,{'Content-Type':MT[path.extname(f)]||'text/plain'});s.end(fs.readFileSync(f))}).listen(8123);
const dark=process.argv[2]==='dark';const sh=n=>({path:`shot-${dark?'d':'l'}-${n}.png`});
const ok=(c,m)=>{console.log((c?'  ✓ ':'  ✗ ')+m);if(!c)process.exitCode=1};const sleep=t=>new Promise(r=>setTimeout(r,t));
(async()=>{const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
const H={lat:44.6337,lon:-1.0236};
const cx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true,colorScheme:dark?'dark':'light',geolocation:{latitude:H.lat,longitude:H.lon,accuracy:8},permissions:['geolocation'],locale:'fr-FR',timezoneId:'Europe/Paris'});
const pg=await cx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message+' '+(e.stack||'').split('\n')[1]));pg.on('console',m=>m.type()==='error'&&errs.push(m.text()));
const cors={'access-control-allow-origin':'*','content-type':'application/json'};let ov=0;
await cx.route(/overpass/,r=>{ov++;const q=decodeURIComponent(r.request().postData().replace(/\+/g,' '));if(ov===1)return r.fulfill({status:504,headers:cors,body:'busy'});return r.fulfill({headers:cors,body:fs.readFileSync(/natural/.test(q)?'lr-bg-teich.json':'lr-teich10.json')})});
await cx.route(/geo\.api\.gouv/,r=>r.fulfill({headers:cors,body:JSON.stringify([{nom:'Le Teich',mairie:{coordinates:[H.lon,H.lat]},codesPostaux:['33470'],population:9180}])}));
await cx.route(/data\.geopf/,r=>{const q=r.request().url();const f=(n,c,la,lo)=>({geometry:{coordinates:[lo,la]},properties:{label:n+' '+c,name:n,postcode:'33470',city:c,type:'street',street:n}});r.fulfill({headers:cors,body:JSON.stringify({features:/boissiere/i.test(q)?[{...f('Allée de Boissière','Baignes',45.38,-0.23)},f('Allée de Boissière','Gujan-Mestras',44.6356,-1.0720)]:/arcachon/i.test(q)?[f('Boulevard de la Plage','Arcachon',44.6620,-1.1700)]:[f('Allée de Boissière','Gujan-Mestras',44.6356,-1.0720)]})})});
await pg.addInitScript(()=>{window.__v=[];window.__s=[];navigator.vibrate=p=>{__v.push(p);return true};if(window.speechSynthesis)speechSynthesis.speak=u=>__s.push(u.text)});
await pg.goto('http://localhost:8123/LowRoute/');await sleep(500);await pg.screenshot(sh('1-accueil'));
await pg.click('#hgo');await pg.screenshot(sh('2-ville'));
await pg.fill('#cq','le teich');await pg.waitForSelector('#cs button');await pg.click('#cs button');
await pg.waitForSelector('#dq',{timeout:20000});ok(true,'ville chargée malgré un premier serveur occupé');await sleep(1500);await pg.screenshot(sh('3-carte'));
ok(await pg.evaluate(()=>!!zone.bg&&!!zone.bg.sea),'fond de carte et Bassin dessinés');
await pg.evaluate(()=>MAP.fit([[-9000,-9000],[9000,9000]]));await sleep(400);await pg.screenshot(sh('4-vue-large'));
await pg.fill('#dq','boissiere');await sleep(700);ok(/Gujan/.test(await pg.textContent('#ds button')),'adresses de la zone proposées en premier');await pg.screenshot(sh('5-recherche'));await pg.click('#ds button');await pg.waitForSelector('#drive');await sleep(500);await pg.screenshot(sh('6-trajet'));
const cmp=async()=>pg.evaluate(()=>({low:R.low.c,std:R.std.c,n:R.low.ev.length}));const lv={};for(const a of['danger','lift','strict']){await pg.click(`[data-av=${a}]`);lv[a]=await cmp()}console.log('   ',JSON.stringify(lv));ok(lv.strict.low.lift<=lv.lift.low.lift&&lv.lift.low.lift<=lv.danger.low.lift,'3 niveaux de protection cohérents');
await pg.click('[data-av=danger]');
await pg.click('[data-b]');await sleep(300);await pg.screenshot(sh('7-hauteur'));const h0=await pg.evaluate(()=>LR.heightOf(net.B[bump],meas,'lift'));const bi=await pg.evaluate(()=>net.B[bump].id);await pg.click('#hp');await pg.click('#hp');await pg.click('#hs');ok(await pg.evaluate(([i,h])=>meas[i]===h+1,[bi,h0]),'hauteur mesurée enregistrée');
await pg.evaluate(i=>{delete meas[i];LS.set('meas',meas);compute();render()},bi);
// conduite réelle : positions GPS successives
await pg.click('#drive');await pg.waitForFunction(()=>nav&&nav.r);await sleep(800);
const net=LR.load(LR.parseRoads(JSON.parse(fs.readFileSync('lr-teich10.json')),await pg.evaluate(()=>net.z.box)));
const go=async(x,y,acc=6)=>{const[la,lo]=net.ll(x,y);await cx.setGeolocation({latitude:la,longitude:lo,accuracy:acc})};
const rt=()=>pg.evaluate(()=>({pts:nav.r.pts,cum:nav.r.cum,L:nav.r.L,ev:nav.r.ev.map(e=>[e.dist,e.r]),d:nav.d,rer:nav.rer,seg:nav.r.seg}));
let r=await rt();console.log('    trajet',(r.L/1000).toFixed(2),'km, ralentisseurs à',r.ev.map(e=>Math.round(e[0])).join(' '));
let d=0,al=null,maxErr=0,shot=0,ack=0;const V=17;
const N=(a)=>a+(Math.random()-.5)*8;
let jump=0;while(d<r.ev[0][0]+120){if(d>400&&!jump){jump=1;d=r.ev[0][0]-500;await pg.evaluate(f=>{nav.tr.d=f;nav.tgt=nav.d=f},d)}d+=V;const p=LR.posAt(r,d);await go(N(p.x),N(p.y));await sleep(1000);const s=await pg.evaluate(()=>({d:nav.d,al:!document.getElementById('alert').hidden,ev:nav.ev.map(e=>e.s),rer:nav.rer,bd:document.getElementById('bd').textContent,v:__v.length}));if(!jump||d>r.ev[0][0]-400)maxErr=Math.max(maxErr,Math.abs(s.d-d));
 if(s.al&&al==null){al=r.ev[0][0]-d;console.log('    1re alerte à',Math.round(al),'m',s.bd);await pg.screenshot(sh('8-alerte'))}
 if(al!=null&&!ack&&await pg.$('#ack')){await sleep(100);await pg.click('#ack');ack=1;await sleep(150);await pg.screenshot(sh('9-alerte-vue'))}
 if(s.rer){ok(false,'recalcul intempestif à '+d);break}}
ok(al>=325&&al<=375,'alerte ralentisseur à environ 350 m ('+Math.round(al)+' m)');ok(maxErr<45,'suivi GPS fluide, écart max '+Math.round(maxErr)+' m');ok(await pg.evaluate(()=>__v.length>0),'vibration demandée');ok(await pg.evaluate(()=>__s.filter(x=>/plateau/.test(x)).length)===1,'une seule annonce pour deux plateaux collés');console.log('    voix :',await pg.evaluate(()=>__s));
// sortie d'itinéraire : on prend une autre voie au prochain carrefour
let si=r.seg.findIndex(s=>s.to>d+60);let path=null;
for(let i=si;i<r.seg.length-1&&!path;i++){const nd=net.head(r.seg[i].d);for(const w of net.outs[nd]){if(w===r.seg[i+1].d||(w^1)===r.seg[i].d||net.edges[w>>1].L<140||!net.allowed(r.seg[i].d,w)||net.edges[w>>1].rb)continue;path={at:r.seg[i].to,w};break}}
while(d<path.at){d=Math.min(path.at,d+V);const p=LR.posAt(r,d);await go(p.x,p.y);await sleep(900)}
const e=net.edges[path.w>>1],P=path.w&1?e.pts.slice().reverse():e.pts;const c=[0];for(let i=1;i<P.length;i++)c.push(c[i-1]+Math.hypot(P[i][0]-P[i-1][0],P[i][1]-P[i-1][1]));let rec=null;
for(let q=12;q<e.L;q+=12){const p=LR.posAt({pts:P,cum:c},q);await go(p.x,p.y);await sleep(900);const o=await pg.evaluate(()=>nav.rer);if(o){const off=LR.project(r.pts,p.x,p.y).d;rec=[q,off];await sleep(300);await pg.screenshot(sh('10-recalcul'));break}}
ok(rec&&rec[1]>=38&&rec[1]<100,'recalcul après sortie, à '+(rec?Math.round(rec[1]):'?')+' m de l\'itinéraire');
// arrivée hors connexion
await cx.setOffline(true);r=await rt();d=r.d;const far=Math.max(d,r.L-260);{const p=LR.posAt(r,far);await pg.evaluate(f=>{nav.tr.d=f;nav.tgt=nav.d=f},far);await go(p.x,p.y);await sleep(1000);d=far}
while(d<r.L){d+=V;const p=LR.posAt(r,Math.min(d,r.L));await go(p.x,p.y);await sleep(900);if(await pg.evaluate(()=>nav.done))break}
await sleep(500);ok(await pg.evaluate(()=>!!nav.done),'arrivée détectée, hors connexion');await pg.screenshot(sh('11-arrivee'));await pg.click('#fin');
await pg.reload();await pg.waitForSelector('#dq',{timeout:10000});ok(true,'redémarrage complet hors connexion, ville rouverte');
await pg.fill('#dq','rue de');await sleep(600);ok((await pg.$$('#ds button')).length>0,'recherche de rue hors connexion');await cx.setOffline(false);
await pg.fill('#dq','arcachon');await sleep(700);await pg.click('#ds button');await pg.waitForSelector('#wide');ok(true,'destination hors zone : propose d\'étendre');await pg.screenshot(sh('12-hors-zone'));
// débordement horizontal
for(const w of[320,390]){await pg.setViewportSize({width:w,height:700});ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.getElementById('sheet').scrollWidth<=document.getElementById('sheet').clientWidth),'pas de débordement en '+w+' px')}
await pg.setViewportSize({width:1280,height:800});await pg.fill('#dq','boissiere');await sleep(700);await pg.click('#ds button');await sleep(800);await pg.screenshot(sh('13-pc'));
// refus GPS
const c2=await b.newContext({viewport:{width:390,height:844}});const p2=await c2.newPage();await p2.goto('http://localhost:8123/LowRoute/');await p2.click('#hgo');await p2.click('#near');await p2.waitForSelector('.warn');ok(/refus/i.test(await p2.textContent('.warn')),'refus du GPS expliqué');
console.log('erreurs :',errs.filter(e=>!/504|ERR_INTERNET|Failed to load/.test(e)));if(errs.some(e=>!/504|ERR_INTERNET|Failed to load/.test(e)))process.exitCode=1;
await b.close();srv.close()})().catch(e=>{console.error(e);process.exit(1)});
