/* Backroad – moteur : réseau routier, ralentisseurs, itinéraires, guidage.
   Aucune dépendance au navigateur : le même fichier sert aux tests automatiques. */
(function (root) {
"use strict";

/* ---------- Règles du moteur (reprises de la démo) ---------- */
const MODELS = [
  { n: "Porsche 911 GT3 RS", gc: 100, lift: 40, opt: false, src: "garde au sol 100 mm, relevage avant ≈ +40 mm" },
  { n: "Ferrari 296 GTB", gc: 110, lift: 40, opt: true, src: "garde au sol 110 mm à vide, relevage avant en option, jusqu'à +40 mm" },
  { n: "Lamborghini Huracán STO", gc: 116, lift: 40, opt: false, src: "garde au sol 116 mm à vide, relevage avant ≈ +40 mm" },
  { n: "McLaren 750S", gc: 107, lift: 0, opt: false, src: "garde au sol 107 mm à vide, relevage non compté (hauteur non publiée)" },
  { n: "Lotus Emira", gc: 125, lift: 0, opt: false, src: "garde au sol 125 mm à vide, sans système de relevage" }];
const MARGIN = 15; /* marge de sécurité (mm) */
const TYPES = ["Dos-d'âne", "Plateau surélevé", "Coussin berlinois", "Ralentisseur court"], EST = [10, 10, 7, 8];
const TC = { hump: 0, yes: 0, dynamic_bump: 0, dip: 0, double_dip: 0, table: 1, cushion: 2, bump: 3, mini_bumps: 3 };
const RL = { ok: "Franchissable", lift: "Relevage requis", danger: "Contact châssis" };
const AVOID = { danger: { ok: .1, lift: 1.5, danger: 60 }, lift: { ok: .1, lift: 6, danger: 120 }, strict: { ok: .1, lift: 60, danger: 600 } };
const risk = (h, v) => { const mm = h * 10; return mm <= v.gc - MARGIN ? "ok" : v.lift && mm <= v.gc + v.lift - MARGIN ? "lift" : "danger" };
/* m = MODELS.length : voiture saisie par l'utilisateur, own = {gc, lift} en mm */
const vehicle = (m, lift, own) => { if (m === MODELS.length && own) return { n: "Autre voiture", gc: own.gc, lift: own.lift, src: "" }; const M = MODELS[m] || MODELS[0]; return { n: M.n, gc: M.gc, lift: M.opt && !lift ? 0 : M.lift, src: M.src } };
/* hauteur retenue : relevé s'il existe, sinon estimation ; +1 cm non vérifié en protection Maximale */
const heightOf = (b, meas, mode) => meas && meas[b.id] != null ? meas[b.id] : EST[b.t] + (mode === "strict" ? 1 : 0);

/* ---------- Requêtes OpenStreetMap (Overpass) ---------- */
const bboxOf = (lat, lon, km) => { const d = km / 110.54, e = km / (111.32 * Math.cos(lat * Math.PI / 180)); return [lat - d, lon - e, lat + d, lon + e] };
const bs = b => b.map(x => x.toFixed(5)).join(",");
const roadQuery = b => `[out:json][timeout:60][bbox:${bs(b)}];way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"][service!~"^(parking_aisle|driveway|drive-through|emergency_access)$"][area!=yes]->.w;.w out body qt;node(w.w)->.n;.n out skel qt;node[traffic_calming]->.t;.t out body qt;node.n[barrier];out body qt;node.n[highway=traffic_signals];out body qt;node.n[highway=motorway_junction];out body qt;node.n[~"^max(height|weight|weightrating|width)$"~"."];out body qt;relation[type=restriction];out body qt;way[bridge][bridge!=no];out tags geom qt;`;
const backQuery = b => `[out:json][timeout:60][bbox:${bs(b)}];(way[natural~"^(water|wetland|coastline|wood)$"];way[landuse~"^(forest|residential)$"];way[leisure=park];way[railway=rail][!service];way[waterway=river];relation[natural=water];);out geom qt;`;

/* ---------- Conversion des données brutes en zone légère ---------- */
const CL = { motorway: 0, trunk: 0, motorway_link: 0, trunk_link: 0, primary: 1, primary_link: 1, secondary: 1, secondary_link: 1, tertiary: 2, tertiary_link: 2, unclassified: 3, residential: 3, living_street: 3, service: 4 };
const DEF = { motorway: 120, trunk: 90, motorway_link: 60, trunk_link: 50, primary: 65, primary_link: 45, secondary: 60, secondary_link: 40, tertiary: 50, tertiary_link: 35, unclassified: 45, residential: 30, living_street: 15, service: 15 };
/* ce qu'il faut savoir d'une voie pour la vitesse légale : m autoroute, d chaussées séparées, p route prioritaire, u agglomération, h limite propre aux poids lourds, b aux bus, w [vitesse, tonnes], f/r limite par sens, c hors de France */
const speedTags = (t, ow, rb) => { const s = {}, V = k => vmax({ maxspeed: t[k] }), all = ["maxspeed", "maxspeed:type", "source:maxspeed", "maxspeed:source", "zone:traffic", "zone:maxspeed"].map(k => t[k] || "").join(" ");
  if (t.highway === "motorway") s.m = 1; else if (t.dual_carriageway === "yes" || t.motorroad === "yes" && ow || ow && !rb && /^(trunk|primary|secondary)$/.test(t.highway) && vmax(t) >= 80) s.d = 1;
  if (/^(designated|yes)/.test(t.priority_road || "")) s.p = 1; if (/urban/i.test(all)) s.u = 1;
  const h = V("maxspeed:hgv") || V("maxspeed:goods"), b = V("maxspeed:bus"), f = V("maxspeed:forward"), r = V("maxspeed:backward"); if (h) s.h = h; if (b) s.b = b; if (f) s.f = f; if (r) s.r = r;
  const c = /(\d+)\s*@\s*\(?\s*(?:max)?weight(?:rating)?\s*>=?\s*(\d+(?:\.\d+)?)/.exec(t["maxspeed:conditional"] || t["maxspeed:hgv:conditional"] || ""); if (c) s.w = [+c[1], +c[2]];
  const o = /\b([A-Z]{2}):/.exec(all); return { s, ev: o ? (o[1] === "FR" ? 1 : -1) : /^D ?\d/.test(t.ref || "") ? 1 : /^\d+$/.test(t.ref || "") ? -2 : 0 } };
/* ce que disent les panneaux de direction : l bretelle, r numéro de la route, j numéro de sortie, dr route annoncée, dl/dn directions et routes voie par voie ; un élément par sens */
const signTags = (t, ow) => { const g = {}, one = k => [t[k + ":forward"] || (ow === 1 && t[k]) || "", t[k + ":backward"] || (ow === 2 && t[k]) || ""], f1 = s => s.split("|")[0].split(";")[0].trim(), put = (n, a) => { if (a.some(Boolean)) g[n] = a };
  if (/_link$/.test(t.highway)) g.l = 1; if (t.ref && CL[t.highway] < 2) g.r = f1(t.ref); if (t["junction:ref"]) g.j = f1(t["junction:ref"]); put("dr", one("destination:ref").map(f1)); put("dl", one("destination:lanes")); put("dn", one("destination:ref:lanes")); return Object.keys(g).length ? g : 0 };
/* près d'une frontière : chaque voie prend le pays des trois voies identifiées les plus proches */
const abroad = (W, P) => { if (!W.some(w => w.ev === -1)) return; const E = W.filter(w => w.ev).map(w => [...P.get(w.nd[w.nd.length >> 1]), w.ev]); for (const w of W) { let v = w.ev; if (!v) { const [x, y] = P.get(w.nd[w.nd.length >> 1]), b = [[1e18, 0], [1e18, 0], [1e18, 0]]; for (const e of E) { const d = (e[0] - x) ** 2 + (e[1] - y) ** 2; if (d < b[2][0]) { b[2] = [d, Math.sign(e[2])]; b.sort((a, c) => a[0] - c[0]) } } v = b[0][1] + b[1][1] + b[2][1] } if (v < 0) w.sp.c = 1 } };
/* vitesses légales en France selon le véhicule : [autoroute, chaussées séparées, autres routes, agglomération, autres routes non prioritaires] (Code de la route R413-8, R413-8-1, R413-10) ; null : règles des voitures */
const legal = T => !T ? null : T.bus9 ? [100, 90, 80, 50, 80] : T.w <= 3.5 ? null : !T.goods ? [110, 100, 80, 50, 80] : T.w <= 12 ? [90, 90, 80, 50, 80] : [90, 80, 80, 50, T.trail ? 60 : 80];
/* limite sur une voie : v à afficher, hi au-delà de laquelle l'excès est certain, n précision ; null : inconnue */
function speedLimit(e, back, T) { const s = e.sp, base = s && (back ? s.r : s.f) || e.lim || 0, g = legal(T), out = (v, hi, n) => v ? { v, hi: hi || v, n: n || "" } : null; if (!g) return out(base);
  if (!s && s !== 0) return base <= 50 ? out(base) : T.goods && base >= 110 ? out(90) : null; /* carte d'avant la mise à jour */
  if (s && s.c) return base <= 50 ? out(base) : null; /* hors de France : la règle française ne vaut pas */
  const own = Math.min(T.goods && s && s.h || 999, T.bus9 && s && s.b || 999, s && s.w && T.w > s.w[1] ? s.w[0] : 999), c = v => Math.min(v, base || 999, own);
  if (s && s.m) return out(c(g[0])); if (!base) return own < 999 ? out(own) : null; if (s && s.u) return out(c(g[3])); if (base <= 50) return out(c(50));
  if (s && s.d) return out(c(g[1])); if (base < 80) { const hi = c(g[2]), v = s && s.p ? hi : Math.min(hi, g[4]); return out(v, hi, hi > 50 ? "50 en agglomération" : "") }
  const hi = c(g[2]), v = s && s.p ? hi : Math.min(hi, g[4]); return out(v, hi, v < hi ? hi + " si route prioritaire" : "") }
const vmax = t => { let m = t.maxspeed; if (!m) return 0; if (/urban/.test(m)) return 50; if (/rural/.test(m)) return 80; if (/motorway/.test(m)) return 130; if (/walk/.test(m)) return 20; const n = parseInt((m.match(/\d+/) || [])[0]); /* « 30 », « FR:zone30 », « FR:30 » */ return n > 0 && n <= 130 ? n : 0 };

/* ---------- Gabarit : hauteur, poids, longueur, largeur, interdictions poids lourds ---------- */
/* nombre en mètres ou en tonnes ; null si illisible (alors traité comme inconnu, jamais comme « ça passe ») */
const metres = s => { s = String(s).trim().replace(",", "."); let m = s.match(/^(\d+)\s*(?:'|ft)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|''|in)?)?$/); if (m) return +m[1] * .3048 + (+m[2] || 0) * .0254; m = s.match(/^(\d+(?:\.\d+)?)\s*(m|cm)?$/i); if (!m) return null; const v = +m[1]; return /cm/i.test(m[2] || "") || v > 60 ? v / 100 : v };
const tonnes = s => { const m = String(s).trim().replace(",", ".").match(/^(\d+(?:\.\d+)?)\s*(t|kg|tonnes?)?$/i); if (!m) return null; const v = +m[1]; return /kg/i.test(m[2] || "") || v >= 1000 ? v / 1000 : v };
const ACC = v => /^(no|private|agricultural|forestry|use_sidepath)$/.test(v) ? 1 : /^(destination|delivery|customers|permit|discouraged)$/.test(v) ? 2 : 0;
const conds = s => String(s).split(/;(?![^(]*\))/).map(x => x.match(/^\s*([^@]+?)\s*@\s*\(?(.*?)\)?\s*$/)).filter(Boolean).map(m => [m[1], m[2]]);
/* limites d'une voie (ou d'un point) ; 0 si aucune. h hauteur ; hq 1 = « plus bas que la normale » sans chiffre ; hd 1 = vérifiée sans limite ;
   w [[tonnes, desserte admise, marchandises seulement]] ; l longueur ; wd largeur ; ax essieu ; a [[interdit 1 / desserte 2, qui, à partir de t]] ; nar étroite */
function limits(t) {
  const q = {}, dirs = ["", ":forward", ":backward"], low = (k, v) => { if (v != null && (q[k] == null || v < q[k])) q[k] = v };
  for (const d of dirs) for (const k of ["maxheight", "maxheight:physical"]) { const v = t[k + d]; if (v == null) continue; const p = k !== "maxheight"; for (const y of String(v).split(";")) { const x = y.trim(); if (/^(default|none)$/.test(x)) { if (!p) q.hd = 1; continue } const m = /^(below_default|no_sign|no_indications|unsigned)$/.test(x) ? null : metres(x); if (m == null) { if (/below/.test(x)) q.hq = 1; else q.hu = 1 } else low("h", Math.round((p ? m - .2 : m) * 100) / 100) } }
  if (t["maxheight:lanes"] && q.h == null) q.hu = 1; if (t["maxheight:signed"] === "no" && q.h == null) q.hd = 1; /* vérifié sur place : aucun panneau, donc 4,30 m au moins */
  const W = []; for (const d of dirs) for (const k of ["maxweight", "maxweightrating"]) for (const g of ["", ":hgv", ":goods"]) { const v = t[k + g + d]; let exc = 0; for (const [val, c] of conds(t[k + g + ":conditional"] || "")) { if (/^(none|no|unlimited)$/.test(val)) { if (/destination|delivery|access|desserte/.test(c)) exc = 1 } else { const n = tonnes(val); if (n != null) W.push([n, 0, g ? 1 : 0]) } } if (v == null || /^(none|default|unsigned|no)$/.test(v)) continue; for (const x of String(v).split(";")) { const n = tonnes(x); if (n != null) W.push([n, exc, g ? 1 : 0]); else q.wu = 1 } }
  /* maxweight et maxweightrating recopient souvent le même panneau : l'exception « sauf desserte » de l'un vaut pour l'autre */
  if (W.length) q.w = W.filter((x, i) => !W.some((y, j) => j !== i && y[0] === x[0] && y[2] === x[2] && (y[1] > x[1] || (y[1] === x[1] && j < i))));
  for (const d of dirs) { for (const k of ["maxlength", "maxlength:hgv"]) if (t[k + d]) low("l", metres(t[k + d])); for (const k of ["maxwidth", "maxwidth:physical"]) if (t[k + d]) low("wd", metres(t[k + d])); if (t["maxaxleload" + d]) low("ax", tonnes(t["maxaxleload" + d])) }
  const A = []; for (const k of ["hgv", "goods", "motorhome", "hgv_articulated", "trailer"]) { let base = 0; for (const d of dirs) if (t[k + d]) base = base === 1 ? 1 : ACC(t[k + d]) || base; let soft = 0;
    for (const [val, c] of conds(t[k + ":conditional"] || "")) { const n = (c.match(/(?:weight|maxweightrating|weightrating)\s*>=?\s*(\d+(?:[.,]\d+)?)/) || [])[1]; if (/^(yes|permissive|designated)$/.test(val)) { if (/destination|delivery|access/.test(c)) soft = 1 } else { const a = ACC(val); if (a) A.push([a, k, n ? +n.replace(",", ".") : 0, /\d:\d|Mo|Tu|We|Th|Fr|Sa|Su|PH/.test(c) ? 1 : 0]) } }
    if (base) A.push([base === 1 && soft ? 2 : base, k, 0, 0]) }
  if (A.length) q.a = A; const w = metres(t.width || t.est_width || ""); if (t.narrow === "yes" || (w && w < 3)) q.nar = 1;
  return Object.keys(q).length ? q : 0 }
const joinQ = (a, b) => { if (!a) return b; if (!b) return a; const q = { ...a }; for (const k of ["h", "l", "wd", "ax"]) if (b[k] != null) q[k] = q[k] == null ? b[k] : Math.min(q[k], b[k]); for (const k of ["hq", "hu", "wu", "nar"]) if (b[k]) q[k] = 1; for (const k of ["w", "a"]) if (b[k]) q[k] = [...(q[k] || []), ...b[k]]; return q };
/* véhicule : {k, goods, home, artic, trail, w tonnes, h, l, wd mètres, ax tonnes} */
const HM = .1; /* marge gardée sous un panneau de hauteur (m) */
const NOSIGN = 4.3; /* en France, un passage de moins de 4,30 m doit être signalé */
const F1 = x => String(Math.round(x * 100) / 100).replace(".", ",");
/* ce que la voie k impose à ce véhicule : no = interdit, dest = desserte seulement, warn = à vérifier sur place */
function verdict(q, T) { const no = [], dest = [], warn = []; if (!q) return { no, dest, warn }; const by = q.me ? q.me === 2 ? " (donnée importée)" : " (saisie par vous)" : "";
  if (q.hm != null && T.h > q.hm - HM + 1e-6) no.push({ t: "h", v: q.hm, s: "hauteur limitée à " + F1(q.hm) + " m" + by });
  if (q.h != null) { if (T.h > q.h - HM + 1e-6) no.push({ t: "h", v: q.h, s: "hauteur limitée à " + F1(q.h) + " m" + (q.mh ? by : "") }) } else if (q.hq) (T.h > 3 ? no : warn).push({ t: "hu", s: "passage plus bas que la normale, hauteur non chiffrée" }); else if (q.hu || (q.u && !q.hd)) warn.push({ t: "hu", s: q.tn ? "tunnel sans hauteur renseignée" : "pont sans hauteur renseignée" });
  for (const [n, exc, g, own] of q.w || []) if (T.w > n + 1e-6 && (!g || T.goods)) (exc ? dest : no).push({ t: "w", v: n, s: "interdit à plus de " + F1(n) + " t" + (exc ? ", sauf desserte" : "") + (own ? by : "") });
  if (q.wu) warn.push({ t: "w", s: "limite de poids illisible dans les données" });
  if (q.l != null && T.l > q.l + 1e-6) no.push({ t: "l", v: q.l, s: "longueur limitée à " + F1(q.l) + " m" });
  if (q.wd != null && T.wd > q.wd + 1e-6) no.push({ t: "wd", v: q.wd, s: "largeur limitée à " + F1(q.wd) + " m" });
  if (q.ax != null && T.ax > q.ax + 1e-6) no.push({ t: "ax", v: q.ax, s: "charge par essieu limitée à " + F1(q.ax) + " t" });
  for (const [c, k, n, tm] of q.a || []) { const me = k === "hgv" ? T.goods && T.w > 3.5 : k === "goods" ? T.goods : k === "motorhome" ? T.home : k === "hgv_articulated" ? T.artic : T.trail; if (!me || (n && T.w <= n)) continue; const s = (k === "motorhome" ? "interdit aux camping-cars" : k === "goods" ? "interdit au transport de marchandises" : k === "trailer" ? "interdit aux remorques" : "interdit aux poids lourds") + (n ? " de plus de " + F1(n) + " t" : "") + (c === 2 ? ", sauf desserte" : "") + (tm ? " (selon l'horaire)" : ""); (c === 2 ? dest : no).push({ t: "a", s }) }
  if (q.nar && T.wd > 2.2) warn.push({ t: "nar", s: "voie étroite" });
  return { no, dest, warn } }

function parseRoads(json, box) {
  const lat0 = (box[0] + box[2]) / 2, lon0 = (box[1] + box[3]) / 2, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  const P = new Map(), tags = new Map(), ways = [], rel = [], calm = [], sg = [], nq = new Map(), br = [];
  for (const e of json.elements) {
    if (e.type === "node") {
      P.set(e.id, [Math.round((e.lon - lon0) * kx * 10) / 10, Math.round((lat0 - e.lat) * ky * 10) / 10]);
      if (e.tags) { { const q = limits(e.tags); if (q) nq.set(e.id, q); else if (e.tags.barrier === "height_restrictor") nq.set(e.id, { hq: 1 }) } if (e.tags.highway === "traffic_signals" && !sg.includes(e.id)) sg.push(e.id); if (e.tags.barrier || e.tags.highway === "motorway_junction") tags.set(e.id, e.tags); if (e.tags.traffic_calming in TC) calm.push([e.id, TC[e.tags.traffic_calming]]) }
    } else if (e.type === "way" && e.geometry) br.push(e); else if (e.type === "way") ways.push(e); else if (e.type === "relation") rel.push(e);
  }
  /* un obstacle fixe ferme la voie ; un portail seulement s'il est privé */
  const shut = id => { const t = tags.get(id); if (!t) return false; const a = t.motorcar || t.motor_vehicle || t.vehicle || t.access;
    if (/^(yes|permissive|destination|designated|customers)$/.test(a || "")) return false;
    if (/^(no|private)$/.test(a || "")) return true; return /^(bollard|block|cycle_barrier|jersey_barrier|debris|log|planter|motorcycle_barrier|bus_trap|sump_buster)$/.test(t.barrier) };
  const W = [], use = new Map();
  for (const w of ways) {
    const t = w.tags || {}, a = t.motorcar || t.motor_vehicle || t.vehicle || t.access;
    if (/^(no|private|forestry|agricultural|delivery|military)$/.test(a || "")) continue;
    const nd = w.nodes.filter(id => P.has(id)); if (nd.length < 2) continue;
    const rb = t.junction === "roundabout" || t.junction === "circular";
    let ow = /^(yes|true|1)$/.test(t.oneway || "") ? 1 : t.oneway === "-1" ? 2 : 0;
    if (!ow && t.oneway !== "no" && (rb || t.highway === "motorway" || t.highway === "motorway_link")) ow = 1;
    const real = vmax(t);
    /* panneaux de direction et voies de circulation, dans chaque sens */
    const cl = s => (s || "").split("|")[0].split(";").slice(0, 2).map(x => x.trim()).filter(Boolean).join(" / "), x = [cl(t["destination:forward"] || (ow !== 2 && t.destination)), cl(t["destination:backward"] || (ow === 2 && t.destination)), t["turn:lanes:forward"] || (ow === 1 && t["turn:lanes"]) || "", t["turn:lanes:backward"] || (ow === 2 && t["turn:lanes"]) || ""];
    let q = limits(t); if ((t.tunnel && t.tunnel !== "no") || (t.covered && t.covered !== "no")) q = { ...(q || {}), u: 1, tn: 1 };
    const sp = speedTags(t, ow, rb); W.push({ gd: signTags(t, ow), sp: sp.s, ev: sp.ev, q, mw: /^motorway/.test(t.highway) ? 1 : 0, ly: +t.layer || (t.bridge && t.bridge !== "no" ? 1 : t.tunnel && t.tunnel !== "no" ? -1 : 0), x: x.some(Boolean) ? x : 0, id: w.id, nd, ow, rb: rb ? 1 : 0, cl: CL[t.highway], spd: real ? Math.max(8, Math.min(real, 130) * .85) : DEF[t.highway], lim: real, nm: t.name || t.ref || (t["destination:ref"] ? "direction " + t["destination:ref"] : ""), slow: a === "destination" || a === "customers" ? 1 : 0, tc: t.traffic_calming in TC ? TC[t.traffic_calming] : -1 });
    nd.forEach((id, i) => use.set(id, (use.get(id) || 0) + (i === 0 || i === nd.length - 1 ? 2 : 1)));
  }
  abroad(W, P); for (const w of W) if (!Object.keys(w.sp).length) w.sp = 0;
  const nI = new Map(), n = [], names = [], nmI = new Map();
  /* un nœud barré n'est jamais partagé : chaque côté devient une impasse */
  const node = id => { if (shut(id)) { n.push(P.get(id)); return n.length - 1 } let i = nI.get(id); if (i == null) { i = n.length; nI.set(id, i); n.push(P.get(id)) } return i };
  const nameI = s => { if (!s) return -1; let i = nmI.get(s); if (i == null) { i = names.length; nmI.set(s, i); names.push(s) } return i };
  const e = [], b = [], on = new Map(), wE = new Map(), calmT = new Map(calm);
  const addB = (id, t, x, y, per) => { b.push({ id, t, x, y, on: per }); };
  const put = (id, k, s) => { let a = on.get(id); if (!a) on.set(id, a = []); a.push([k, Math.round(s * 10) / 10]) };
  for (const w of W) {
    const nm = nameI(w.nm), ks = []; let st = 0;
    const cut = (i, j) => { /* tronçon entre deux carrefours */
      const seq = w.nd.slice(i, j + 1), pts = seq.map(id => P.get(id)), k = e.length; let L = 0;
      const mine = []; if (calmT.has(seq[0])) mine.push([seq[0], 0]);
      for (let q = 1; q < pts.length; q++) { L += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]); if (calmT.has(seq[q])) mine.push([seq[q], L]) }
      if (L < .05) return; mine.forEach(([id, s]) => put(id, k, s));
      let q = w.q; for (const id of seq) if (nq.has(id)) q = joinQ(q, nq.get(id));
      e.push({ gd: w.gd, sp: w.sp, q, mw: w.mw, ly: w.ly, w: w.id, a: node(seq[0]), b: node(seq[seq.length - 1]), ow: w.ow, rb: w.rb, cl: w.cl, spd: Math.round(w.spd), lim: w.lim, nm, slow: w.slow, x: w.x, mid: pts.slice(1, -1).flat() }); ks.push([k, L]) };
    for (let i = 1; i < w.nd.length; i++) if (i === w.nd.length - 1 || use.get(w.nd[i]) > 1 || shut(w.nd[i])) { cut(st, i); st = i }
    wE.set(w.id, ks.map(q => q[0]));
    if (w.tc >= 0 && ks.length) w.ks = ks;
  }
  /* ralentisseurs posés sur la chaussée (nœud de la voie) : rattachement exact */
  const lone = [];
  for (const [id, t] of calm) { const p = P.get(id), per = on.get(id); if (per) addB("n" + id, t, p[0], p[1], per); else if (!use.has(id)) lone.push([id, t, p]) }
  const G = grid(n, e);
  /* ralentisseur dessiné à côté de la voie : voie la plus proche (25 m) et toutes celles à moins de 6 m de plus */
  for (const [id, t, p] of lone) { const near = G.near(p[0], p[1], 25); if (!near.length) continue; const q0 = near[0]; addB("n" + id, t, q0.x, q0.y, near.filter(q => q.d <= q0.d + 6).map(q => [q.k, Math.round(q.s * 10) / 10])) }
  /* plateau tracé comme un morceau de rue : un seul ralentisseur, annoncé à l'entrée du plateau */
  for (const w of W) if (w.ks) {
    const own = new Set(w.ks.map(q => q[0])); if (b.some(x => x.on.some(o => own.has(o[0])))) continue;
    const mid = w.ks[w.ks.length >> 1], c = at(n, e[mid[0]], mid[1] / 2); addB("w" + w.id, w.tc, c[0], c[1], w.ks.map(q => [q[0], Math.round(q[1] / 2 * 10) / 10])) }
  /* deux coussins côte à côte = un seul passage */
  const B = []; for (const x of b) { const tw = B.find(y => y.t === x.t && Math.hypot(y.x - x.x, y.y - x.y) < 8 && y.on.some(o => x.on.some(p => p[0] === o[0]))); if (tw) x.on.forEach(o => { if (!tw.on.some(p => p[0] === o[0])) tw.on.push(o) }); else B.push(x) }
  /* ponts au-dessus d'une voie : chaque passage est repéré, même sans hauteur renseignée */
  for (const w of br) { const ly = +(w.tags || {}).layer || 1, g = w.geometry.filter(Boolean).map(p => [(p.lon - lon0) * kx, (lat0 - p.lat) * ky]);
    for (let i = 1; i < g.length; i++) { const A = g[i - 1], C = g[i], dx = C[0] - A[0], dy = C[1] - A[1]; for (const c of G.near((A[0] + C[0]) / 2, (A[1] + C[1]) / 2, Math.hypot(dx, dy) / 2 + 2)) { const E = e[c.k]; if (E.w === w.id || E.ly >= ly || (E.mw && !(E.q && (E.q.h != null || E.q.hq || E.q.hu)))) continue; /* autoroute sans limite connue : conçue pour les poids lourds, un pont bas y serait signalé */
      const p = [n[E.a]]; for (let j = 0; j < E.mid.length; j += 2) p.push([E.mid[j], E.mid[j + 1]]); p.push(n[E.b]); let L = 0;
      for (let j = 1; j < p.length; j++) { const ex = p[j][0] - p[j - 1][0], ey = p[j][1] - p[j - 1][1], l = Math.hypot(ex, ey), D = dx * ey - dy * ex; if (Math.abs(D) > 1e-6) { const f = ((p[j - 1][0] - A[0]) * ey - (p[j - 1][1] - A[1]) * ex) / D, h = ((p[j - 1][0] - A[0]) * dy - (p[j - 1][1] - A[1]) * dx) / D; if (f >= 0 && f <= 1 && h >= 0 && h <= 1) { const s = Math.round((L + h * l) * 10) / 10; if (s > 1.5 && s < L + l + .1) { E.q = { ...(E.q || {}), u: 1 }; const S = E.q.s = E.q.s ? E.q.s.slice() : []; if (!S.some(z => Math.abs(z - s) < 25)) S.push(s) } } } L += l } } } }
  /* interdictions de tourner */
  const r = [];
  for (const R of rel) { const kh = R.tags && R.tags["restriction:hgv"], k = R.tags && (R.tags.restriction || kh), ex = R.tags && R.tags.except || ""; if (!k || !/^(no|only)_/.test(k)) continue;
    const only = !R.tags.restriction || /motorcar/.test(ex) ? 1 : /hgv/.test(ex) ? 2 : 0; if (only === 1 && !kh && /hgv/.test(ex)) continue; /* 1 = poids lourds seulement, 2 = tous sauf poids lourds */
    const f = R.members.filter(m => m.role === "from" && m.type === "way"), t = R.members.filter(m => m.role === "to" && m.type === "way"), v = R.members.filter(m => m.role === "via");
    if (v.length !== 1 || v[0].type !== "node" || !nI.has(v[0].ref)) continue; const vn = nI.get(v[0].ref);
    const pick = ms => ms.flatMap(m => wE.get(m.ref) || []).filter(q => e[q].a === vn || e[q].b === vn); const F = pick(f), T = pick(t); if (F.length && T.length) r.push(only ? [/^only/.test(k) ? 1 : 0, vn, F, T, only] : [/^only/.test(k) ? 1 : 0, vn, F, T]) }
  const jx = {}; for (const [id, i] of nI) { const t = tags.get(id); if (t && t.highway === "motorway_junction" && t.ref) jx[i] = t.ref.split(";")[0].trim() }
  return { v: 6, jx, lat0, lon0, box, n, e: e.map(x => x.gd ? [x.a, x.b, x.ow, x.rb, x.cl, x.spd, x.lim, x.nm, x.slow, x.mid, x.x, x.q || 0, x.sp || 0, x.gd] : x.sp ? [x.a, x.b, x.ow, x.rb, x.cl, x.spd, x.lim, x.nm, x.slow, x.mid, x.x, x.q || 0, x.sp] : x.q ? [x.a, x.b, x.ow, x.rb, x.cl, x.spd, x.lim, x.nm, x.slow, x.mid, x.x, x.q] : x.x ? [x.a, x.b, x.ow, x.rb, x.cl, x.spd, x.lim, x.nm, x.slow, x.mid, x.x] : [x.a, x.b, x.ow, x.rb, x.cl, x.spd, x.lim, x.nm, x.slow, x.mid]), m: names, b: B, r, sg: sg.map(id => P.get(id)) };
}
function at(n, e, s) { const p = [n[e.a]]; for (let i = 0; i < e.mid.length; i += 2) p.push([e.mid[i], e.mid[i + 1]]); p.push(n[e.b]); let L = 0; for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (L + l >= s) { const f = l ? (s - L) / l : 0; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f] } L += l } return p[p.length - 1] }

/* index spatial : voies proches d'un point */
function grid(n, e) {
  const C = 100, H = new Map(), geo = e.map(x => x.pts || (() => { const p = [n[x.a]]; for (let i = 0; i < x.mid.length; i += 2) p.push([x.mid[i], x.mid[i + 1]]); p.push(n[x.b]); return p })());
  geo.forEach((p, k) => { const seen = new Set(); for (let i = 1; i < p.length; i++) { const x0 = Math.floor(Math.min(p[i][0], p[i - 1][0]) / C), x1 = Math.floor(Math.max(p[i][0], p[i - 1][0]) / C), y0 = Math.floor(Math.min(p[i][1], p[i - 1][1]) / C), y1 = Math.floor(Math.max(p[i][1], p[i - 1][1]) / C); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const q = x * 100003 + y; if (seen.has(q)) continue; seen.add(q); let a = H.get(q); if (!a) H.set(q, a = []); a.push(k) } } });
  const near = (x, y, R, ok) => { const c = Math.ceil(R / C), X = Math.floor(x / C), Y = Math.floor(y / C), done = new Set(), out = [];
    for (let i = -c; i <= c; i++) for (let j = -c; j <= c; j++) for (const k of H.get((X + i) * 100003 + Y + j) || []) { if (done.has(k)) continue; done.add(k); if (ok && !ok(k)) continue; const q = project(geo[k], x, y); if (q.d <= R) { q.k = k; out.push(q) } }
    return out.sort((a, b) => a.d - b.d) };
  return { near };
}
function project(p, x, y, i0, i1) { let L = 0, best = { d: 1e9 }; for (let i = 1; i < p.length; i++) { const ax = p[i - 1][0], ay = p[i - 1][1], dx = p[i][0] - ax, dy = p[i][1] - ay, l2 = dx * dx + dy * dy, l = Math.sqrt(l2), f = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, px = ax + dx * f, py = ay + dy * f, d = Math.hypot(px - x, py - y); if (d < best.d && (i0 == null || (i >= i0 && i <= i1))) best = { d, s: L + f * l, x: px, y: py, ang: Math.atan2(dy, dx) * 180 / Math.PI, i }; L += l } return best }

/* ---------- Réseau prêt à l'emploi ---------- */
const adiff = (a, b) => ((a - b + 540) % 360 + 360) % 360 - 180;
function load(z) {
  const kx = 111320 * Math.cos(z.lat0 * Math.PI / 180), ky = 110540, n = z.n;
  const edges = z.e.map(([a, b, ow, rb, cl, spd, lim, nm, slow, mid, x, q, sp, gd]) => { const pts = [n[a]]; for (let i = 0; i < mid.length; i += 2) pts.push([mid[i], mid[i + 1]]); pts.push(n[b]); let L = 0; const cum = [0]; for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(L) } return { a, b, ow, rb, cl, spd, lim, name: nm >= 0 ? z.m[nm] : "", slow, x: x || 0, q: q || 0, sp: z.v < 5 ? null : sp || 0, gd: gd || 0, pts, cum, L, bumps: [] } });
  const B = z.b.map((x, i) => { x.on.forEach(([k, s]) => edges[k].bumps.push([i, s])); return { ...x, street: edges[x.on[0][0]].name || "voie sans nom" } });
  /* sens de circulation : arc = 2k (sens du tracé) ou 2k+1 (sens inverse) */
  const M = edges.length * 2, head = d => d & 1 ? edges[d >> 1].a : edges[d >> 1].b, tail = d => d & 1 ? edges[d >> 1].b : edges[d >> 1].a, open = d => d & 1 ? edges[d >> 1].ow !== 1 : edges[d >> 1].ow !== 2;
  const outs = n.map(() => []); for (let d = 0; d < M; d++) if (open(d)) outs[tail(d)].push(d);
  const adj = n.map(() => []); for (let d = 0; d < M; d++) adj[tail(d)].push(d); /* toutes les rues visibles au carrefour, sens interdits compris */
  /* deux jeux d'interdictions de tourner : voitures et poids lourds */
  const rules = hgv => { const ban = new Set(), only = new Map();
  for (const [o, v, F, T, who] of z.r) if (!who || (who === 1) === hgv) for (const f of F) for (const fd of [2 * f, 2 * f + 1]) { if (head(fd) !== v) continue; const td = T.flatMap(t => [2 * t, 2 * t + 1]).filter(d => tail(d) === v); if (o) only.set(fd, new Set(td)); else td.forEach(t => ban.add(fd * M + t)) }
  return (d, w) => { const o = only.get(d); if (o && !o.has(w)) return false; return !ban.has(d * M + w) } };
  const allowed = rules(false), allowedT = rules(true);
  /* composante principale : on ne part ni n'arrive dans une voie isolée */
  const comp = scc(n.length, outs, head), cnt = new Map(); comp.forEach(c => cnt.set(c, (cnt.get(c) || 0) + 1)); let main = -1, mc = 0; cnt.forEach((c, k) => { if (c > mc) { mc = c; main = k } });
  const usable = k => comp[edges[k].a] === main && comp[edges[k].b] === main;
  const G = grid(n, edges);
  const net = { z, n, edges, B, outs, adj, M, head, tail, open, allowed, allowedT, usable, G,
    xy: (lat, lon) => [(lon - z.lon0) * kx, (z.lat0 - lat) * ky], ll: (x, y) => [z.lat0 - y / ky, z.lon0 + x / kx],
    inside: (lat, lon) => lat > z.box[0] && lat < z.box[2] && lon > z.box[1] && lon < z.box[3] };
  /* ralentisseur ajouté par l'utilisateur : posé sur la voie k à l'abscisse s ; renvoie son rang */
  net.addBump = (b, k, s) => { const e = edges[k], i = B.length; B.push({ id: b.id, t: b.t, x: b.x, y: b.y, on: [[k, s]], street: e.name || "voie sans nom", own: 1 }); e.bumps.push([i, s]); return i };
  /* point sur la voie la plus proche ; street : préfère la rue de l'adresse ; head : sens de marche */
  net.snap = (x, y, o = {}) => { for (const R of [120, 400, 1500]) { const c = G.near(x, y, R, usable); if (!c.length) continue;
      const nm = o.street && norm(o.street); let best = null, bs = 1e9;
      for (const q of c.slice(0, 60)) { const e = edges[q.k]; let s = q.d; if (o.bad && o.bad(q.k)) s += 25; if (nm && q.d < 150 && norm(e.name) === nm) s -= 120; if (e.cl === 4) s += 8;
        if (o.head != null) { const df = Math.abs(adiff(q.ang, o.head)); const okF = open(2 * q.k) && df < 60, okB = open(2 * q.k + 1) && df > 120; if (!okF && !okB) s += 40 }
        if (s < bs) { bs = s; best = q } } return best } return null };
  return net;
}
function scc(N, outs, head) { /* Tarjan itératif */
  const id = new Int32Array(N).fill(-1), low = new Int32Array(N), comp = new Int32Array(N).fill(-1), st = [], pos = new Int32Array(N); let t = 0, c = 0;
  for (let r = 0; r < N; r++) { if (id[r] >= 0) continue; const cs = [r]; id[r] = low[r] = t++; st.push(r);
    while (cs.length) { const u = cs[cs.length - 1]; if (pos[u] < outs[u].length) { const w = head(outs[u][pos[u]++]); if (id[w] < 0) { id[w] = low[w] = t++; st.push(w); cs.push(w) } else if (comp[w] < 0) low[u] = Math.min(low[u], id[w]) } else { cs.pop(); if (cs.length) { const p = cs[cs.length - 1]; low[p] = Math.min(low[p], low[u]) } if (low[u] === id[u]) { let w; do { w = st.pop(); comp[w] = c } while (w !== u); c++ } } } }
  return comp }
const norm = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-'’]/g, " ").replace(/\s+/g, " ").trim();

/* ---------- Itinéraire (sur les arcs : respecte sens uniques et interdictions de tourner) ---------- */
/* from/to : {k, s} ; o : {mode:"low"|"std", avoid, v, meas, head} */
/* accès d'un véhicule à chaque voie : 0 libre, 1 interdite, 2 desserte. Gardé en mémoire tant que le véhicule ne change pas */
const tkey = T => [T.goods, T.home, T.artic, T.trail, T.w, T.h, T.l, T.wd, T.ax].join();
function gates(net, T) { const k = tkey(T); if (net.gk !== k) { net.gk = k; net.gc = net.edges.map(e => { if (!e.q) return 0; const v = verdict(e.q, T); return v.no.length ? 1 : v.dest.length ? 2 : 0 }) } return net.gc }
const heavy = T => T.w > 3.5;
/* vitesse réaliste d'un véhicule lourd selon la voie */
const spdOf = (e, T) => { if (!T) return e.spd; if (e.cT === T) return e.cS; const m = speedLimit(e, 0, T); e.cT = T; return e.cS = Math.min(e.spd, (!heavy(T) ? [105, 75, 60, 35, 15] : T.goods ? [80, 65, 50, 30, 12] : [95, 72, 56, 32, 13])[e.cl], legal(T) && m ? m.hi * .92 : 999) };
const DZ = 1500; /* « sauf desserte » : admis seulement près du départ ou de l'arrivée (m) */
function route(net, from, to, o) {
  const T = o.truck, { edges, M, head, outs, open, B } = net, allowed = T && T.goods && heavy(T) ? net.allowedT : net.allowed, avoid = o.avoid || "lift", v = o.v;
  const gc = T ? gates(net, T) : null, big = T && T.l > 9; let shutE = null, soft = null;
  if (T) { const p = at2(edges[from.k], from.s), z = at2(edges[to.k], to.s), near = e => { const m = e.pts[e.pts.length >> 1]; return Math.hypot(m[0] - p[0], m[1] - p[1]) < DZ || Math.hypot(m[0] - z[0], m[1] - z[1]) < DZ };
    shutE = k => gc[k] === 1 || (gc[k] === 2 && !near(edges[k])); 
    /* grands axes préférés ; pont sans hauteur renseignée évité si le détour est court */
    soft = k => { const e = edges[k]; let m = [1, 1, 1.15, 1.6, 3][e.cl]; if (!big) m = 1 + (m - 1) / 3; if (gc[k] === 2) m *= 3; if (e.q && e.q.nar) m *= big ? 4 : 1.5; return m } }
  const turn = !big ? null : (d, w) => { const a = edges[d >> 1], b = edges[w >> 1], x = angAt(a, d & 1 ? .1 : a.L - .1) + (d & 1 ? 180 : 0), y = angAt(b, w & 1 ? b.L - .1 : .1) + (w & 1 ? 180 : 0), t = Math.abs(adiff(y, x)); return t > 135 ? 4 : t > 105 ? 1 : t > 60 ? .2 : 0 };
  const pen = T ? null : B.map(b => o.mode === "low" ? AVOID[avoid][risk(heightOf(b, o.meas, avoid), v)] : .02);
  /* coût d'un arc entre deux abscisses mesurées dans le sens de marche ; un ralentisseur posé pile au départ de l'arc a déjà été compté */
  const part = (d, s0, s1, first) => { const e = edges[d >> 1]; let c = (s1 - s0) / (spdOf(e, T) * 1000 / 60) * (e.slow ? 3 : 1); if (T) { c *= soft(d >> 1); if (e.q && T.h > 2.5 && (e.q.hu || (e.q.u && !e.q.hd && e.q.h == null))) c += [0, .15, .4, 1.5, 2][e.cl]; return c } /* un grand axe n'est jamais quitté juste pour un pont non renseigné : l'alerte suffit */ for (const [bi, bs] of e.bumps) { const s = d & 1 ? e.L - bs : bs; if ((s > s0 + .3 || (first && s >= s0)) && s <= s1 + .3) c += pen[bi] } return c };
  const F = M, dist = new Float64Array(M + 1).fill(Infinity), prev = new Int32Array(M + 1).fill(-1), done = new Uint8Array(M + 1);
  const HC = [], HD = []; const push = (c, d) => { let i = HC.length; HC.push(c); HD.push(d); while (i > 0) { const p = (i - 1) >> 1; if (HC[p] <= c) break; HC[i] = HC[p]; HD[i] = HD[p]; i = p } HC[i] = c; HD[i] = d };
  const pop = () => { const d = HD[0], c = HC.pop(), x = HD.pop(), L = HC.length; if (L) { let i = 0; for (;;) { let m = 2 * i + 1; if (m >= L) break; if (m + 1 < L && HC[m + 1] < HC[m]) m++; if (HC[m] >= c) break; HC[i] = HC[m]; HD[i] = HD[m]; i = m } HC[i] = c; HD[i] = x } return d };
  let fin = null; const endAt = (c, d, p, s0) => { if (c < dist[F]) { dist[F] = c; prev[F] = p; fin = { d, s0 }; push(c, F) } };
  const eF = edges[from.k], eT = edges[to.k];
  for (const d of [2 * from.k, 2 * from.k + 1]) { if (!open(d)) continue; const s = d & 1 ? eF.L - from.s : from.s; let ex = 0;
    if (o.head != null) { const a = angAt(eF, from.s) + (d & 1 ? 180 : 0); if (Math.abs(adiff(a, o.head)) > 100) { if (big) continue; ex = 4 } } /* faire demi-tour coûte 4 min ; jamais demandé à un poids lourd */
    /* départ sur une voie interdite : on en sort, mais jamais en passant sous l'obstacle */
    if (T && gc[from.k] === 1) { const q = eF.q, V = verdict(q, T).no, lo = Math.min(from.s, d & 1 ? 0 : eF.L), hi = Math.max(from.s, d & 1 ? 0 : eF.L); if (V.some(x => x.t !== "a") && (!q.s || q.s.some(z => z > lo && z < hi)) && V.some(x => x.t[0] === "h")) continue }
    if (to.k === from.k && !(T && gc[to.k] === 1)) { const t = d & 1 ? eT.L - to.s : to.s; if (t >= s) endAt(ex + part(d, s, t, true), d, -1, s) }
    const c = ex + part(d, s, eF.L, true); if (c < dist[d]) { dist[d] = c; push(c, d) } }
  while (HC.length) { const d = pop(); if (d === F) break; if (done[d]) continue; done[d] = 1; const u = head(d), c0 = dist[d], os = outs[u];
    for (const w of os) { const back = (w ^ 1) === d; if (back && (os.length > 1 || big)) continue; if (!allowed(d, w)) continue; if (T && shutE(w >> 1)) continue; const c1 = c0 + (back ? 1 : .03) + (turn ? turn(d, w) : 0);
      if ((w >> 1) === to.k) endAt(c1 + part(w, 0, w & 1 ? eT.L - to.s : to.s), w, d, 0);
      if (done[w]) continue; const c = c1 + part(w, 0, edges[w >> 1].L); if (c < dist[w]) { dist[w] = c; prev[w] = d; push(c, w) } } }
  if (dist[F] === Infinity) { o.reach = done; return null }
  const seq = [fin.d]; let p = prev[F]; while (p >= 0) { seq.unshift(p); p = prev[p] }
  return build(net, seq, from, to, o) }
const at2 = (e, s) => { let i = 1; while (i < e.cum.length - 1 && e.cum[i] < s) i++; const l = e.cum[i] - e.cum[i - 1], f = l ? Math.max(0, Math.min(1, (s - e.cum[i - 1]) / l)) : 0; return [e.pts[i - 1][0] + (e.pts[i][0] - e.pts[i - 1][0]) * f, e.pts[i - 1][1] + (e.pts[i][1] - e.pts[i - 1][1]) * f] };
/* contrôle indépendant : tout ce que ce trajet impose au véhicule, voie par voie, dans l'ordre */
function audit(net, r, T) { const out = []; r.seg.forEach((g, i) => { const e = net.edges[g.k], q = e.q; if (!q) return; const v = verdict(q, T), rv = g.d & 1, off = i ? 0 : r.s0, len = g.to - g.from;
    const pos = (q.s || []).map(s => (rv ? e.L - s : s) - off).filter(s => s > -1 && s < len + 1), put = (x, r0) => { const under = x.t[0] === "h"; if (under && q.s && !pos.length) return; for (const p of under && pos.length ? pos : [0]) { const D = Math.max(0, g.from + p), pv = out.find(z => z.s === x.s && z.r === r0 && z.street === e.name && Math.abs((z.end || z.dist) - g.from) < 3 && !(under && pos.length)); if (pv) { pv.end = g.to; continue } out.push({ ...x, r: r0, k: g.k, i, street: e.name, dist: D, end: under && pos.length ? D : g.to }) } };
    v.no.forEach(x => put(x, "no")); v.dest.forEach(x => put(x, "dest")); v.warn.forEach(x => put(x, "warn"));
    if (q.h != null && T.h <= q.h - HM + 1e-6 && q.h < T.h + .8) put({ t: "h", v: q.h, s: "hauteur limitée à " + F1(q.h) + " m" + (q.mh ? q.me === 2 ? " (donnée importée)" : " (saisie par vous)" : "") }, "ok") });
  return out.sort((a, b) => a.dist - b.dist) }
const posKey = (net, r, c) => { const g = r.seg[c.i], e = net.edges[c.k], s = c.dist - g.from + (c.i ? 0 : r.s0); return g.d & 1 ? e.L - s : s };
/* alertes en route ; all : annonce aussi les interdictions (trajet choisi malgré elles) */
const truckEv = (net, r, all) => r.chk.filter(c => c.r === "no" || c.r === "dest" ? all : c.t[0] === "h").map(c => { const no = c.r === "no" || c.r === "dest"; return { k: 1, bi: (no ? "x" : "t") + c.k + "/" + (net.edges[c.k].q.s ? Math.round(posKey(net, r, c)) : 0), h: no ? 0 : c.v || 0, r: no ? "danger" : c.r === "ok" ? "ok" : "lift", type: c.s, street: c.street || "voie sans nom", dist: c.dist } });
/* itinéraire d'un véhicule au gabarit. Si l'adresse est dans une voie interdite : jusqu'au point autorisé le plus proche */
function truckRoute(net, from, to, o) { const T = o.truck, x = { ...o }, fin = r => { r.chk = audit(net, r, T); /* rien d'interdit ne doit rester, sauf la voie où l'on se trouve déjà */ const bad = r.chk.filter(c => c.r === "no"); if (bad.some(c => c.i > 0)) return null; r.here = bad; r.ev = truckEv(net, r); return r };
  let r = route(net, from, to, x); if (r) return fin(r); const p = at2(net.edges[to.k], to.s), gc = gates(net, T), ok = x.reach; if (!ok) return null; let n = 0;
  for (const c of net.G.near(p[0], p[1], 2500, k => gc[k] !== 1 && net.usable(k) && (ok[2 * k] || ok[2 * k + 1]))) { if (n++ > 5) break; r = route(net, from, { k: c.k, s: c.s }, { ...o }); if (r && (r = fin(r))) { r.short = c.d; r.why = verdict(net.edges[to.k].q, T).no; return r } } return null }
const angAt = (e, s) => { let i = 1; while (i < e.cum.length - 1 && e.cum[i] < s) i++; const a = e.pts[i - 1], b = e.pts[i]; return Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI };

function build(net, seq, from, to, o) {
  const { edges, B, outs, head } = net, pts = [], ev = [], tu = [], seg = [], c = { ok: 0, lift: 0, danger: 0 }, seen = new Set(); let L = 0, mn = 0;
  seq.forEach((d, i) => { const e = edges[d >> 1], rv = d & 1, s0 = i ? 0 : rv ? e.L - from.s : from.s, s1 = i === seq.length - 1 ? (rv ? e.L - to.s : to.s) : e.L;
    const P = rv ? e.pts.slice().reverse() : e.pts; let q = 0; const sub = [];
    const lerp = s => { let t = 0; for (let j = 1; j < P.length; j++) { const l = Math.hypot(P[j][0] - P[j - 1][0], P[j][1] - P[j - 1][1]); if (t + l >= s - 1e-6) { const f = l ? Math.max(0, Math.min(1, (s - t) / l)) : 0; return [P[j - 1][0] + (P[j][0] - P[j - 1][0]) * f, P[j - 1][1] + (P[j][1] - P[j - 1][1]) * f] } t += l } return P[P.length - 1] };
    sub.push(lerp(s0)); for (let j = 1; j < P.length; j++) { q += Math.hypot(P[j][0] - P[j - 1][0], P[j][1] - P[j - 1][1]); if (q > s0 + .01 && q < s1 - .01) sub.push(P[j]) } sub.push(lerp(s1));
    sub.forEach((x, j) => { if (!pts.length || j || pts[pts.length - 1][0] !== x[0] || pts[pts.length - 1][1] !== x[1]) pts.push(x) });
    if (!o.truck) for (const [bi, bs] of e.bumps) { const s = rv ? e.L - bs : bs; if (s < s0 - .3 || s > s1 + .3 || seen.has(bi)) continue; seen.add(bi); const b = B[bi], h = heightOf(b, o.meas, o.avoid || "lift"), r = risk(h, o.v); c[r]++; mn += .15; ev.push({ bi, h, r, type: TYPES[b.t], street: b.street, dist: L + (b.id[0] === "w" ? 0 : Math.max(0, s - s0)) }) }
    seg.push({ d, k: d >> 1, from: L, to: L + s1 - s0 }); L += s1 - s0; mn += (s1 - s0) / (spdOf(e, o.truck) * 1000 / 60) });
  ev.sort((a, b) => a.dist - b.dist);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); L = cum[cum.length - 1];
  const R = { s0: seq[0] & 1 ? edges[seq[0] >> 1].L - from.s : from.s, seq, seg, pts, cum, L, mn, c, ev, tu, key: seq.join() };
  /* manœuvres. Angles en degrés par rapport au sens d'arrivée : 0 = tout droit, + = droite */
  const IN = D => { const a = posAt(R, Math.max(0, D - 15)), b = posAt(R, D); return Math.hypot(b.x - a.x, b.y - a.y) < 1 ? b.ang : Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI };
  const OUT = D => { const a = posAt(R, D), b = posAt(R, Math.min(R.L, D + 15)); return Math.hypot(b.x - a.x, b.y - a.y) < 1 ? b.ang : Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI };
  const dirOf = w => { const e = edges[w >> 1], p = w & 1 ? e.pts[e.pts.length - 1] : e.pts[0], q = at15(e, w & 1); return Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI };
  let rb = null;
  for (let i = 0; i < seq.length - 1; i++) { const e = edges[seq[i] >> 1], f = edges[seq[i + 1] >> 1], D = seg[i].to, node = head(seq[i]), others = outs[node].filter(w => w !== seq[i + 1] && (w ^ 1) !== seq[i]);
    if (f.rb && !e.rb) { rb = { dist: D, ex: [], br: [], in: IN(D) }; continue }
    if (e.rb && f.rb) { if (rb) for (const w of others) if (!edges[w >> 1].rb) { rb.ex.push(D); rb.br.push(adiff(dirOf(w), rb.in)) } continue }
    if (e.rb && !f.rb) { if (rb) { rb.ex.push(D); const a = adiff(OUT(D + 4), rb.in); let c = others.find(w => edges[w >> 1].rb); for (let k = 0; c != null && k < 40; k++) { const os = outs[head(c)]; for (const w of os) if (!edges[w >> 1].rb && w !== seq[i + 1] && (w >> 1) !== (seq[i] >> 1)) { const b = adiff(dirOf(w), rb.in); if (!rb.br.some(q => Math.abs(adiff(q, b)) < 8)) rb.br.push(b) } c = os.find(w => edges[w >> 1].rb); if (c === seq[i]) break }
        tu.push({ dist: rb.dist, end: D, kind: "round", n: rb.ex.length, ex: rb.ex, a, br: rb.br, dir: a > 50 ? "right" : a < -50 ? "left" : "straight", street: f.name, i }) } rb = null; continue }
    if ((seq[i] ^ 1) === seq[i + 1]) { tu.push({ dist: D, kind: "uturn", street: f.name, a: 180, br: [], i }); continue }
    /* bout de bretelle : on s'insère sur la voie rapide */
    if (isLink(e) && isFast(f)) { const m = net.adj[node].find(w => (w >> 1) !== (seq[i + 1] >> 1) && (w >> 1) !== (seq[i] >> 1) && isFast(edges[w >> 1])); if (m != null) { const l = adiff(dirOf(m), IN(D) + 180) > 0; tu.push({ dist: D, kind: l ? "mergel" : "merger", a: l ? -30 : 30, br: [], street: f.name, i }); continue } }
    if (!others.length) continue;
    const ain = IN(D), a = adiff(OUT(D), ain), ab = Math.abs(a), same = !!f.name && f.name === e.name && !(isFast(e) && isLink(f)) /* quitter la voie rapide se dit toujours, même si le nom ne change pas */, alt = others.map(w => ({ b: adiff(dirOf(w), ain), cl: edges[w >> 1].cl })), sd = a > 0 ? "r" : "l";
    /* la même rue qui tourne, sans rue plus droite en face : on suit la chaussée, rien à annoncer */
    if (same && alt.every(x => Math.abs(x.b) > ab + (x.cl > f.cl ? 0 : 25)) && (ab < 70 || alt.every(x => x.cl > f.cl))) continue;
    /* la voie rapide continue, seule une bretelle part : rien à tourner */
    if (isFast(e) && isFast(f) && ab < 15 && (e.gd && e.gd.r) === (f.gd && f.gd.r) && others.every(w => isLink(edges[w >> 1]))) continue;
    const br = net.adj[node].filter(w => w !== seq[i + 1] && (w ^ 1) !== seq[i]).map(w => adiff(dirOf(w), ain)), t = { dist: D, a, br, street: f.name, i };
    if (ab > 45) { t.kind = ab > 125 ? "sharp" + sd : a > 0 ? "right" : "left"; tu.push(t); continue }
    if (ab > 22 && alt.some(x => Math.abs(x.b) < ab && !(same && x.cl > f.cl))) { t.kind = "slight" + sd; tu.push(t); continue }
    /* fourche : deux rues partent presque dans le même sens */
    const fk = alt.filter(x => Math.abs(x.b) <= 45 && Math.abs(x.b - a) <= 65 && !(same && (x.cl > f.cl || ab < Math.abs(x.b))) && !(x.cl === 4 && f.cl < 4) && !(ab < 12 && Math.abs(x.b) > 28 && x.cl >= f.cl)).sort((p, q) => Math.abs(p.b - a) - Math.abs(q.b - a))[0];
    if (fk) { t.kind = a > fk.b ? "keepr" : "keepl"; tu.push(t) } }
  /* deux demi-virages collés (rue à deux chaussées) = une seule manœuvre */
  const solo = t => t.kind === "round" || (t.kind || "")[0] === "m" || (t.kind === "uturn" && !t.end);
  for (let i = tu.length - 1; i > 0; i--) { const a = tu[i - 1], b = tu[i], gap = b.dist - (a.end || a.dist); if (solo(a) || solo(b) || gap > 20 || (gap > 10 && a.a * b.a < 0)) continue; const t = adiff(OUT(b.end || b.dist), IN(a.dist)), ab = Math.abs(t); a.end = b.end || b.dist; a.a = t; a.street = b.street; a.j = b.j ?? b.i; a.kind = ab > 150 ? "uturn" : ab > 125 ? t > 0 ? "sharpr" : "sharpl" : ab > 45 ? t > 0 ? "right" : "left" : ab > 22 ? t > 0 ? "slightr" : "slightl" : null; tu.splice(i, 1) }
  R.tu = tu.filter(t => t.kind);
  /* repères de chaque manœuvre */
  const lights = []; for (const p of net.z.sg || []) { const q = project(R.pts, p[0], p[1]); if (q.d < 3) lights.push(q.s) } lights.sort((a, b) => a - b); R.li = lights.filter((s, i) => !i || s - lights[i - 1] > 25);
  R.tu.forEach((t, n) => { const p0 = n ? R.tu[n - 1].end || R.tu[n - 1].dist : 0, side = /^(right|sharpr|slightr)$/.test(t.kind) ? 1 : /^(left|sharpl|slightl)$/.test(t.kind) ? -1 : 0; t.x = [];
    /* rues du même côté avant celle à prendre : « la 2e à droite » ; 1 = simple accès, ambigu */
    if (side) for (let j = t.i - 1; j >= 0 && seg[j].to > p0 + 1 && t.dist - seg[j].to < 220; j--) { const D = seg[j].to, a0 = IN(D); for (const w of net.adj[head(seq[j])]) { if (w === seq[j + 1] || (w ^ 1) === seq[j]) continue; const b = adiff(dirOf(w), a0) * side; if (b < 30 || b > 155) continue; const sv = edges[w >> 1].cl === 4 ? 1 : 0, o = t.x.find(q => Math.abs(q[0] - D) < 9); if (o) o[1] = Math.min(o[1], sv); else t.x.push([D, sv]) } }
    const k = (t.j ?? t.i) + 1; highway(R, t, k, net); for (let j = k; j < seg.length && seg[j].from < (t.end || t.dist) + 60; j++) { const e = edges[seg[j].k], s = e.x && e.x[seq[j] & 1]; if (s) { t.sign = s; break } }
    for (let j = t.i; j >= 0 && t.dist - seg[j].to < 40 && seg[j].to > p0; j--) { const e = edges[seg[j].k], s = e.x && e.x[2 + (seq[j] & 1)]; if (s) { t.lanes = lanesFor(s, t); break } }
    /* bretelle : le panneau peut être plus loin sur la rampe */
    if (t.cat && t.kind[0] !== "m") { for (let j = k; !t.sign && j < seg.length && isLink(edges[seg[j].k]) && seg[j].from < (t.end || t.dist) + 500; j++) { const e = edges[seg[j].k]; t.sign = e.x && e.x[seq[j] & 1] || "" } } else if (t.cat) t.sign = "";
    if (t.sign) t.sign = nice(t.sign); const u = edges[seg[t.i].k], g = u.gd, z = seq[t.i] & 1; if (g && (g.dl || g.dn) && t.kind !== "round" && t.kind[0] !== "m") { const L = (g.dl && g.dl[z] || "").split("|"), N = (g.dn && g.dn[z] || "").split("|"), n = Math.max(L.length, N.length), T = i => nice([(N[i] || "").split(";")[0], ...(L[i] || "").split(";").slice(0, 2)].map(x => x.trim()).filter(Boolean).join(", "));
      if (!t.lanes && n > 1 && t.sign) { const W = t.sign.split(" / ").map(norm), o = Array.from({ length: n }, (_, i) => [[], (L[i] || "").split(";").some(x => x && W.includes(norm(nice(x)))) ? 1 : 0]), c = o.filter(x => x[1]).length; if (c && c < n) { const on = /r$|^right$/.test(t.kind) ? "slight_right" : "slight_left"; o.forEach(x => { x[0] = [x[1] ? on : "through"] }); t.lanes = o } }
      if (t.lanes && t.lanes.length === n) t.lanes.forEach((x, i) => { x[2] = T(i) }) } });
  /* sorties que l'on ne prend pas : voies à garder pour continuer */
  R.st = []; for (let i = 0; i < seq.length - 1; i++) { const e = edges[seg[i].k], f = edges[seg[i + 1].k], D = seg[i].to, z = seq[i] & 1, s = e.x && e.x[2 + z]; if (!s || !isFast(e) || !isFast(f) || R.tu.some(t => Math.abs(t.dist - D) < 5)) continue; const w = outs[head(seq[i])].find(w => w !== seq[i + 1] && isLink(edges[w >> 1])); if (w == null) continue;
    const right = adiff(dirOf(w), OUT(D)) > 0, A = s.split("|").map(x => x.split(";").map(y => y.trim()).filter(y => y && y !== "none")), go = a => !a.length || a.includes("through"), any = A.some(go), o = A.map(a => [a, any ? go(a) ? 1 : 0 : a.some(y => (right ? /right/ : /left/).test(y) && !/merge/.test(y)) ? 0 : 1]), c = o.filter(x => x[1]).length; if (!c || c === o.length || o.some(x => !x[1] && x[0].every(y => /merge/.test(y)))) continue;
    const L = (e.gd && e.gd.dl && e.gd.dl[z] || "").split("|"); if (L.length === o.length) o.forEach((x, i) => { x[2] = nice(L[i].split(";").slice(0, 2).map(y => y.trim()).filter(Boolean).join(", ")) }); R.st.push({ dist: D, lanes: o, ref: f.gd && f.gd.r || "" }) }
  return R }
/* ---------- Autoroutes et voies rapides ---------- */
const isLink = e => !!(e && e.gd && e.gd.l), isFast = e => !!(e && e.sp && e.cl === 0 && !isLink(e) && (e.sp.m || e.sp.d));
/* « LE TEICH » → « Le Teich » ; « A 40 » et « ZI » ne changent pas */
const nice = s => s.split(/(, | \/ )/).map(x => /\p{Ll}|\d/u.test(x) || x.length < 5 ? x : x.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())).join("");
/* nature de la manœuvre : exit sortie, enter entrée, fork bifurcation, merge insertion */
function highway(R, t, k, net) { const { edges } = net, E = i => R.seg[i] && edges[R.seg[i].k], e = E(t.i), f = E(k); if (!f || t.kind === "uturn") return; let j = k; while (isLink(E(j))) j++; const F = E(j), ref = x => x && x.gd && x.gd.r || "", go = f.gd && f.gd.dr && f.gd.dr[R.seq[k] & 1] || "";
  t.ff = isFast(e) || isLink(e) ? 1 : 0; if (t.kind[0] === "m") { t.cat = "merge"; t.hw = ref(f); t.mw = f.sp.m ? 1 : 0; return }
  if (t.kind !== "round" && isFast(e) && (!isLink(f) ? isFast(f) : isFast(F))) t.cat = "fork"; else if (isLink(f) && isFast(e)) t.cat = "exit"; else if (isLink(f) && isLink(e)) t.cat = "fork"; else if (isLink(f) && isFast(F) || !isLink(f) && f.sp && f.sp.m) t.cat = "enter"; else return;
  t.mw = (t.cat === "exit" ? e : F || f).sp && (t.cat === "exit" ? e : F || f).sp.m ? 1 : 0; t.hw = t.cat === "exit" ? go : isFast(F) ? ref(F) || go : go; if (isFast(e)) t.no = [f.gd && f.gd.j, net.z.jx && net.z.jx[e.b === f.a || e.b === f.b ? e.b : e.a]].find(x => /^\d/.test(x || "")) || "" }
/* « la voie de droite », « les 2 voies de gauche » ; vide si les voies ne se suivent pas */
function laneText(o) { if (!o) return ""; const n = o.length, on = o.map((x, i) => x[1] ? i : -1).filter(i => i >= 0), c = on.length, a = on[0], b = on[c - 1]; if (!c || c === n || b - a !== c - 1) return ""; const s = a === 0 ? "gauche" : b === n - 1 ? "droite" : ""; return s ? c === 1 ? "la voie de " + s : "les " + c + " voies de " + s : c === 1 && n === 3 ? "la voie du milieu" : c === n - 2 ? "les voies du milieu" : "" }
const theRef = r => !r ? "" : (/^[AEO]/.test(r) ? "l'" : "la ") + r;
const at15 = (e, rv) => { const p = rv ? e.pts.slice().reverse() : e.pts; let L = 0; for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (L + l >= 15) { const f = (15 - L) / l; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f] } L += l } return p[p.length - 1] };
/* voies de circulation : [[flèches], à prendre ?] ; rien si l'information n'aide pas */
function lanesFor(s, t) { const ls = s.split("|").map(x => x.split(";").map(y => y.trim()).filter(y => y && y !== "none")), dir = t.kind === "round" ? t.dir : { right: "right", sharpr: "right", slightr: "right", keepr: "right", left: "left", sharpl: "left", slightl: "left", keepl: "left" }[t.kind]; if (ls.length < 2 || !dir) return null;
  const want = dir === "straight" ? [/^through$/] : t.kind[0] === "k" ? [new RegExp("^slight_" + dir + "$"), new RegExp("^(merge_to_)?" + dir + "$"), /^through$/] : [new RegExp("^(sharp_)?" + dir + "$"), new RegExp("^slight_" + dir + "$")];
  for (const w of want) { const o = ls.map(l => [l, l.some(y => w.test(y)) ? 1 : 0]), c = o.filter(x => x[1]).length; if (c) return c < ls.length ? o : null } return null }

/* ---------- Consignes ---------- */
const NTH = ["", "première", "deuxième", "troisième", "quatrième", "cinquième", "sixième", "septième", "huitième"];
const SIDE = { r: "à droite", l: "à gauche" }, sideOf = k => /^(right|.*r)$/.test(k) && k !== "round" ? "r" : "l";
/* rang de la rue parmi celles encore devant ; 0 = incertain, on ne dit rien */
function nth(t, d, lag) { if (!/^(right|left)$/.test(t.kind) || t.dist - d > 200) return 0; const a = t.x.filter(q => q[0] > d - 4); if (a.some(q => q[1] || q[0] < d + lag)) return 0; return a.length < 4 ? a.length + 1 : 0 }
function light(R, t, d) { const l = R.li.filter(s => s > d + 3 && s < t.dist + 6); return l.length && l.length < 4 && t.dist - l[l.length - 1] < 30 ? l.length : 0 }
/* v : version parlée (nombres en lettres) */
function verb(t, n, v) { const k = t.kind, s = SIDE[sideOf(k)], o = i => v ? NTH[i] || i + "e" : i === 1 ? "1re" : i + "e", hw = theRef(t.hw) || (t.mw ? "l'autoroute" : "la voie rapide");
  if (t.cat === "merge") return "Insérez-vous " + s + (v ? " sur " + hw : ""); if (t.cat === "exit") return v ? "Prenez la sortie " + (t.no ? t.no + ", " : "") + s : "Sortez " + s;
  if (t.cat === "fork") return "Restez " + s + (v && t.hw ? " vers " + hw : ""); if (t.cat === "enter" && v) { const c = t.cat; t.cat = ""; const b = verb(t, n, v); t.cat = c; return b.replace(/^À la fourche, restez/, "Restez") + ", pour entrer sur " + hw }
  if (t.cat === "enter" && k[0] === "k") return "Restez " + s;
  if (k === "round") return "Au rond-point, prenez la " + o(t.n) + " sortie" + (v ? t.a > 50 ? ", à droite" : t.a < -50 ? ", à gauche" : Math.abs(t.a) < 30 ? ", tout droit" : "" : "");
  if (k === "uturn") return "Faites demi-tour dès que possible"; if (k[0] === "k") return "À la fourche, restez " + s; if (/^slight/.test(k)) return "Tournez légèrement " + s; if (/^sharp/.test(k)) return "Tournez franchement " + s;
  return n === 1 ? "Prenez la prochaine rue " + s : n > 1 ? "Prenez la " + o(n) + " rue " + s : "Tournez " + s }
/* commerce ou bâtiment bien visible au coin du carrefour */
const SEEN = { fuel: 0, pharma: 1, shop: 1, bank: 2, town: 2, train: 1, lift: 1, school: 3, hotel: 3, bread: 2, food: 4, bar: 4, garage: 3, info: 2 };
function landmarks(R, poi) { for (const t of R.tu) { t.mark = ""; if (t.kind === "uturn" || t.kind === "round") continue; const c = posAt(R, t.dist), a = posAt(R, Math.max(0, t.dist - 15)), l = Math.hypot(c.x - a.x, c.y - a.y) || 1, ux = (c.x - a.x) / l, uy = (c.y - a.y) / l; let bs = 1e9;
    for (const p of poi || []) { const dx = p[2] - c.x, dy = p[3] - c.y, d = Math.hypot(dx, dy); if (d > 38) continue; const w = /^(église|chapelle|temple)/i.test(p[0]) ? 0 : SEEN[p[1]]; if (w == null || p[0].length > 32 || (CATS[p[1]] && p[0] === CATS[p[1]][0] && !/^(fuel|pharma)$/.test(p[1]))) continue; const s = d + w * 7; if (s < bs) { bs = s; const af = dx * ux + dy * uy < -12, w0 = canon(p[0]).split(" ")[0], n = /^(l'|la |le |les )/i.test(p[0]) ? "" : /^(mairie|pharmacie|boulangerie|gare|banque|telecabine|poste|creche|chapelle|boucherie|patisserie|caisse|station|gendarmerie|maison|residence)$/.test(w0) ? "la " : /^(eglise|ecole|hotel|office|auberge|agence|epicerie)$/.test(w0) ? "l'" : /^(restaurant|cafe|garage|college|lycee|credit|supermarche|temple|chalet|bar|telesiege|centre)$/.test(w0) ? "le " : ""; t.mark = (af ? "juste après " + n : "au niveau " + (n === "le " ? "du " : "de " + n)) + p[0] } } } }
function posAt(r, d) { const c = r.cum, p = r.pts; let lo = 1, hi = c.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < d) lo = m + 1; else hi = m } const i = lo, f = Math.max(0, Math.min(1, (d - c[i - 1]) / ((c[i] - c[i - 1]) || 1))), a = p[i - 1], b = p[i] || a; return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI } }

/* position GPS → itinéraire : cherche d'abord près du dernier point connu */
function follow(R, x, y, d, ahead) { let i0 = 1; while (i0 < R.cum.length - 1 && R.cum[i0] < d - 40) i0++; let i1 = i0; while (i1 < R.cum.length - 1 && R.cum[i1] < d + ahead) i1++; return project(R.pts, x, y, i0, i1) }
/* Juge un point GPS : "ok", "wait" (à confirmer), "off" (hors itinéraire → recalcul), "weak" (signal trop imprécis) */
const OFF = 40;
function judge(st, R, fix) { /* fix : {x,y,acc,spd,head} ; st : {d,out,rev} */
  const q = follow(R, fix.x, fix.y, st.d, 300 + (fix.spd || 0) * 5);
  if (fix.acc > 60) return { s: "weak", q };
  const lim = Math.max(OFF, Math.min(55, fix.acc * 1.2));
  /* mauvaise rue prise : on s'écarte ET on roule dans une autre direction, inutile d'attendre 40 m */
  const lost = fix.head != null && fix.spd > 3 && q.d > Math.max(18, fix.acc) && Math.abs(adiff(fix.head, q.ang)) > 50;
  if (q.d > lim || lost) { st.out = (st.out || 0) + 1; return { s: st.out >= 2 || q.d > 90 ? "off" : "wait", q } }
  st.out = 0;
  if (fix.head != null && fix.spd > 4 && Math.abs(adiff(fix.head, q.ang)) > 130) { st.rev = (st.rev || 0) + 1; if (st.rev >= 4) { st.rev = 0; return { s: "off", q } } } else st.rev = 0;
  st.d = Math.max(q.s, st.d - 30); return { s: "ok", q } }

/* ---------- Fond de carte : eau, forêts, parcs, quartiers, voie ferrée ---------- */
function join(ls) { /* met bout à bout des lignes qui se touchent (sens conservé) */
  const S = new Map(), key = p => p[0] + "," + p[1]; ls.forEach(l => S.set(key(l[0]), l)); const used = new Set(), ends = new Set(ls.map(l => key(l[l.length - 1]))), out = [];
  for (const l of [...ls.filter(l => !ends.has(key(l[0]))), ...ls]) { if (used.has(l)) continue; let c = l.slice(); used.add(l); for (;;) { const nx = S.get(key(c[c.length - 1])); if (!nx || used.has(nx)) break; used.add(nx); c = c.concat(nx.slice(1)) } out.push(c) } return out }
const thin = l => { const o = [l[0]]; for (let i = 1; i < l.length; i++) { const p = o[o.length - 1]; if (i === l.length - 1 || Math.hypot(l[i][0] - p[0], l[i][1] - p[1]) > 6) o.push(l[i]) } return o };
function sea(chains, X, Y) { /* trait de côte OSM : l'eau est à droite ; on ferme les zones le long du cadre */
  const rings = [], pcs = [], ins = p => p[0] >= -X && p[0] <= X && p[1] >= -Y && p[1] <= Y, per = 4 * (X + Y);
  const pos = p => { const [x, y] = p, e = 1; if (Math.abs(y + Y) < e) return x + X; if (Math.abs(x - X) < e) return 2 * X + y + Y; if (Math.abs(y - Y) < e) return 2 * X + 2 * Y + X - x; return 4 * X + 2 * Y + Y - y };
  const hit = (a, b) => { let t = 1; const [ax, ay] = a, dx = b[0] - ax, dy = b[1] - ay; for (const [n, d] of [[(dx > 0 ? X : -X) - ax, dx], [(dy > 0 ? Y : -Y) - ay, dy]]) if (d) t = Math.min(t, n / d); return [ax + dx * t, ay + dy * t] };
  for (const c of chains) { const f = c[0], l = c[c.length - 1]; if (f[0] === l[0] && f[1] === l[1] && c.every(ins)) { rings.push(c); continue }
    let cur = null, whole = false; const closed = f[0] === l[0] && f[1] === l[1]; let q = c; if (closed) { const i = c.findIndex(p => !ins(p)); q = c.slice(i).concat(c.slice(1, i + 1)) }
    for (let i = 0; i < q.length; i++) { const p = q[i], o = q[i - 1]; if (ins(p)) { if (!cur) { if (!o) { whole = true; break } cur = [hit(p, o)] } cur.push(p) } else if (cur) { cur.push(hit(o, p)); pcs.push(cur); cur = null } } if (whole || cur) continue }
  const left = new Set(pcs), cor = [[2 * X, [X, -Y]], [2 * X + 2 * Y, [X, Y]], [4 * X + 2 * Y, [-X, Y]], [per, [-X, -Y]]];
  while (left.size) { const s = left.values().next().value; let r = [], c = s; for (;;) { left.delete(c); r = r.concat(c); const e = pos(c[c.length - 1]); let b = null, bd = 1e12; for (const k of [s, ...left]) { let d = pos(k[0]) - e; if (d < 0) d += per; if (d < bd) { bd = d; b = k } }
      cor.map(([p, q]) => [(p - e + per) % per, q]).filter(z => z[0] < bd).sort((a, b) => a[0] - b[0]).forEach(z => r.push(z[1])); if (b === s) break; c = b } rings.push(r) }
  return rings }
function parseBack(json, z) {
  const kx = 111320 * Math.cos(z.lat0 * Math.PI / 180), ky = 110540, g = q => q.map(p => [Math.round((p.lon - z.lon0) * kx), Math.round((z.lat0 - p.lat) * ky)]), o = { water: [], wet: [], wood: [], park: [], res: [], rail: [], river: [] }, coast = [];
  for (const e of json.elements) { const t = e.tags || {}; if (e.type === "relation") { const ls = (e.members || []).filter(m => m.geometry && m.type === "way").map(m => g(m.geometry)); /* sens variable : on essaie d'assembler tel quel */ const rs = join2(ls); if (rs.length) o.water.push(rs.map(thin)); continue } if (!e.geometry) continue; const l = g(e.geometry);
    if (t.natural === "coastline") coast.push(l); else if (t.railway) o.rail.push(thin(l)); else if (t.waterway) o.river.push(thin(l)); else (t.natural === "water" ? o.water : t.natural === "wetland" ? o.wet : t.leisure ? o.park : t.landuse === "residential" ? o.res : o.wood).push([thin(l)]) }
  if (coast.length) { const s = sea(join(coast), (z.box[3] - z.box[1]) / 2 * kx, (z.box[2] - z.box[0]) / 2 * ky); if (s.length) o.sea = s.map(thin) }
  return o }
function join2(ls) { const L = ls.map(l => l.slice()), out = [], eq = (a, b) => a[0] === b[0] && a[1] === b[1]; while (L.length) { let c = L.pop(), go = true; while (go && !eq(c[0], c[c.length - 1])) { go = false; for (let i = 0; i < L.length; i++) { const e = c[c.length - 1]; if (eq(L[i][0], e)) c = c.concat(L[i].slice(1)); else if (eq(L[i][L[i].length - 1], e)) c = c.concat(L[i].slice().reverse().slice(1)); else continue; L.splice(i, 1); go = true; break } } if (eq(c[0], c[c.length - 1])) out.push(c) } return out }

/* ---------- Recherche : lieux, mots-clés, fautes de frappe ---------- */
/* clé : [nom affiché, icône, mots reconnus, test sur les étiquettes OSM] */
const CATS = {
  fuel: ["Station-service", "⛽", "essence carburant gasoil diesel station service pompe sp98", t => t.amenity === "fuel"],
  charge: ["Borne de recharge", "🔌", "borne recharge electrique chargeur", t => t.amenity === "charging_station"],
  park: ["Parking", "🅿️", "parking stationnement garer", t => t.amenity === "parking" && !/^(private|no)$/.test(t.access || "")],
  lift: ["Remontée mécanique", "🚠", "telecabine telepherique telesiege remontee mecanique ski piste funiculaire", t => t.aerialway === "station"],
  food: ["Restaurant", "🍽️", "restaurant resto manger pizzeria brasserie", t => /^(restaurant|fast_food|food_court)$/.test(t.amenity || "")],
  bar: ["Café, bar", "☕", "cafe bar pub boire", t => /^(cafe|bar|pub)$/.test(t.amenity || "")],
  bread: ["Boulangerie", "🥖", "boulangerie pain patisserie", t => /^(bakery|pastry)$/.test(t.shop || "")],
  shop: ["Supermarché", "🛒", "supermarche courses superette epicerie magasin alimentation", t => /^(supermarket|convenience|mall)$/.test(t.shop || "")],
  hotel: ["Hôtel, hébergement", "🛏️", "hotel hebergement dormir auberge gite camping", t => /^(hotel|guest_house|hostel|motel|chalet|apartment|camp_site|caravan_site|alpine_hut)$/.test(t.tourism || "")],
  pharma: ["Pharmacie", "💊", "pharmacie medicament", t => t.amenity === "pharmacy" || t.shop === "chemist"],
  med: ["Santé", "🏥", "hopital urgences clinique medecin docteur sante dentiste", t => /^(hospital|clinic|doctors|dentist)$/.test(t.amenity || "")],
  bank: ["Banque, distributeur", "🏧", "banque distributeur billets retrait dab", t => /^(bank|atm)$/.test(t.amenity || "")],
  garage: ["Garage", "🔧", "garage mecanicien reparation pneus voiture lavage", t => /^(car_repair|tyres|car|car_parts)$/.test(t.shop || "") || t.amenity === "car_wash"],
  train: ["Gare", "🚉", "gare train sncf bus routiere", t => /^(station|halt)$/.test(t.railway || "") || t.amenity === "bus_station"],
  town: ["Mairie, service public", "🏛️", "mairie poste police gendarmerie", t => /^(townhall|post_office|police)$/.test(t.amenity || "")],
  info: ["Office de tourisme", "ℹ️", "office tourisme information", t => t.tourism === "information" && t.information === "office"],
  school: ["École", "🎓", "ecole college lycee creche", t => /^(school|college|university|kindergarten)$/.test(t.amenity || "")],
  wc: ["Toilettes", "🚻", "toilettes wc", t => t.amenity === "toilets"],
  sport: ["Sport, loisirs", "🏟️", "piscine patinoire stade gymnase sport golf loisirs plage", t => /^(sports_centre|swimming_pool|ice_rink|stadium|golf_course|beach_resort|water_park|fitness_centre|marina)$/.test(t.leisure || "")],
  place: ["Quartier, hameau", "📍", "quartier hameau village lieu dit", t => !!t.place],
  other: ["Lieu", "📍", "", t => !!t.name && !!(t.amenity || t.shop || t.tourism || t.leisure) && !/^(bench|waste_basket|recycling|parking_space|information|picnic_site|playground|vending_machine)$/.test(t.amenity || t.tourism || t.leisure || "")] };
const placeQuery = b => `[out:json][timeout:50][bbox:${bs(b)}];(nwr[name][amenity];nwr[name][shop];nwr[name][tourism];nwr[name][leisure];nwr[aerialway=station];nwr[name][railway~"^(station|halt)$"];nwr[amenity~"^(fuel|parking|charging_station|pharmacy|hospital|toilets|atm)$"];node[name][place];);out center tags qt;`;
/* → [nom, catégorie, x, y, détail] */
function parsePlaces(json, z) { const kx = 111320 * Math.cos(z.lat0 * Math.PI / 180), o = [], seen = new Set(); for (const e of json.elements) { const t = e.tags || {}, lat = e.lat ?? (e.center && e.center.lat), lon = e.lon ?? (e.center && e.center.lon); if (lat == null) continue; const c = Object.keys(CATS).find(k => CATS[k][3](t)); if (!c) continue;
    const nm = t.name || t.brand || t.operator || CATS[c][0], x = Math.round((lon - z.lon0) * kx), y = Math.round((z.lat0 - lat) * 110540), id = canon(nm) + c + Math.round(x / 60) + "," + Math.round(y / 60); if (seen.has(id)) continue; seen.add(id);
    o.push([nm, c, x, y, c === "place" ? t.place : [[t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" "), t["addr:city"]].filter(Boolean).join(", ")]) } return o }
const ABR = { av: "avenue", ave: "avenue", bd: "boulevard", bld: "boulevard", blvd: "boulevard", boul: "boulevard", rte: "route", ch: "chemin", che: "chemin", chem: "chemin", pl: "place", imp: "impasse", all: "allee", sq: "square", st: "saint", ste: "sainte", fg: "faubourg", fbg: "faubourg", r: "rue", res: "residence", lot: "lotissement", crs: "cours" };
const STOP = new Set("le la les l de du des d a au aux en et sur pour un une pres proche proches plus moi vers chez".split(" "));
/* texte comparable : sans accents ni ponctuation, abréviations développées */
const canon = t => norm(String(t).replace(/œ/gi, "oe").replace(/[.,;:()\/"«»]/g, " ")).split(" ").map(w => ABR[w] || w).join(" ");
const words = t => { const a = canon(t).split(" ").filter(Boolean), b = a.filter(w => !STOP.has(w)); return b.length ? b : a };
/* distance de frappe ; deux lettres inversées = une faute */
function typo(a, b, max) { if (Math.abs(a.length - b.length) > max) return 9; let p2 = null, p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) { c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1) } p2 = p; p = c } return p[b.length] }
function hit(w, ts) { let s = 0; const num = /^\d/.test(w), mx = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0; for (const t of ts) { if (t === w) return 1; if (num) continue; if (t.startsWith(w)) s = Math.max(s, w.length > 2 ? .92 : .8); else if (w.length > 3 && t.includes(w)) s = Math.max(s, .7); else if (mx && !/^\d/.test(t)) { if (typo(w, t, mx) <= mx) s = Math.max(s, .75); else if (t.length > w.length && typo(w, t.slice(0, w.length), mx) <= mx) s = Math.max(s, .65) } } return s }
/* note un résultat : {l nom, d détail, c catégorie, km} ; cov = part des mots retrouvés (0 à 1) */
function scoreOf(q, r) { const qs = words(q), n = words(r.l), d = words(r.d || ""), c = r.c && CATS[r.c] ? CATS[r.c][2].split(" ") : []; const h = words(r.hid || ""); let sum = 0, inName = 0, cat = 0; for (const w of qs) { const a = hit(w, n), b = Math.max(hit(w, d), hit(w, h)) * .85, k = hit(w, c) * .9; if (k > .8) cat++; sum += Math.max(a, b, k); if (a >= .65) inName++ }
  const cov = qs.length ? sum / qs.length : 0, full = canon(r.l), cq = canon(q); return { cov, s: cov * 100 + (full === cq ? r.big ? 26 : 12 : full.startsWith(cq) ? 6 : 0) + 6 * inName / Math.max(1, n.length) + (cat && cat === qs.length ? 22 : 0) - Math.min(45, 6 * Math.log2(1 + (r.km || 0))) } } /* « essence », « parking » : le type compte plus que le nom */
/* trie, retire les doublons et les résultats sans rapport */
function rank(q, list, max = 12) { const a = list.map(r => ({ ...r, ...scoreOf(q, r) })).filter(r => r.cov >= .45).sort((x, y) => y.s - x.s), best = a.length ? Math.max(...a.map(r => r.cov)) : 0, o = [];
  for (const r of a) { if (r.cov < best - .3) continue; const n = canon(r.l); if (o.some(p => canon(p.l) === n && Math.hypot((p.lat - r.lat) * 110.5, (p.lon - r.lon) * 78) < (p.k === "rue" && r.k === "rue" ? 1.5 : .2))) continue; o.push(r); if (o.length >= max) break } return o }
/* coordonnées tapées ou lien Google Maps / Plans collé */
function coords(q) { let t = String(q); try { t = decodeURIComponent(t) } catch (_) { } const m = t.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) || t.match(/(-?\d{1,2}[.]\d{3,})\s*[,; ]\s*(-?\d{1,3}[.]\d{3,})/); if (!m) return null; const lat = +m[1], lon = +m[2]; return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null }

/* ---------- Fichier de relevés : hauteurs mesurées + ralentisseurs ajoutés ---------- */
const packData = (meas, added, zones, fills) => JSON.stringify({ app: "lowroute", v: 1, meas, add: added.map(({ id, t, lat, lon, street }) => ({ id, t, lat, lon, street })), dz: (zones || []).map(({ id, l, p, street, at }) => ({ id, l, p, street, at })), fi: (fills || []).map(({ id, p, h, w, v, street, at }) => ({ id, p, h, w, v, street, at })) });
/* ---------- Infos complétées par l'utilisateur ---------- */
/* fiche : {id, p:[[lat, lon, angle]], h mètres (0 : aucun panneau), w tonnes, v km/h, street, at, im importée}. Une donnée connue de la carte n'est jamais assouplie, seulement complétée ou durcie */
const spotOf = (net, k, s) => { const e = net.edges[k], q = posAt(e, s ?? e.L / 2), [lat, lon] = net.ll(q.x, q.y); return [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6, Math.round(angAt(e, s ?? e.L / 2))] };
/* point de repère qui retrouve sûrement la voie k (deux voies peuvent se superposer) */
const spotSure = (net, k, s) => { const e = net.edges[k]; for (const x of s != null ? [s] : [.5, .4, .6, .3, .7, .2, .8, .1, .9].map(f => f * e.L)) { const p = spotOf(net, k, x), c = spotEdge(net, p); if (c && c.k === k) return p } return null };
const spotEdge = (net, p) => { if (!net.inside(p[0], p[1])) return null; const [x, y] = net.xy(p[0], p[1]); let b = null; for (const c of net.G.near(x, y, 6, () => true)) { const a = Math.abs(adiff(angAt(net.edges[c.k], c.s), p[2])), g = Math.min(a, 180 - a); if (g > 20) continue; const z = c.d + g / 20; if (!b || z < b.z) b = { k: c.k, s: c.s, z } } return b };
function applyFills(net, fills) { const by = new Map(); for (const f of fills || []) for (const p of f.p) { const c = spotEdge(net, p); if (!c) continue; let a = by.get(c.k); if (!a) by.set(c.k, a = []); a.push({ f, s: c.s }) }
  for (const [k, a] of by) { const e = net.edges[k], q = { ...(e.q || {}) }, H = a.filter(x => x.f.h != null); e.fid = a[a.length - 1].f.id; e.me = 1; q.me = a.some(x => x.f.im) ? 2 : 1;
    if (H.length) { const n = H.filter(x => x.f.h > 0).map(x => x.f.h), lo = n.length ? Math.min(...n) : null, all = !q.s || q.s.length < 2 || q.s.every(s => H.some(x => Math.abs(x.s - s) < 12));
      if (q.h != null) { if (lo != null && lo < q.h) { q.h = lo; q.mh = 1 } } else if (!all) { if (lo != null) q.hm = lo } else if (lo != null) { q.h = lo; q.mh = 1 } else if (!q.hq) { q.hd = 1; delete q.hu } }
    for (const x of a) if (x.f.w) q.w = [...(q.w || []), [x.f.w, 0, 0, 1]]; if (a.some(x => x.f.w)) delete q.wu;
    const V = a.filter(x => x.f.v).map(x => x.f.v); if (V.length && !e.lim) { e.lim = Math.min(...V); e.spd = Math.max(8, Math.round(e.lim * .85)); e.mv = 1 }
    e.q = q } net.gk = null; net.mk = null; return by.size }
const sameSpot = (a, b) => a.id === b.id || a.p.some(p => b.p.some(q => { const g = Math.abs(adiff(p[2], q[2])); return Math.min(g, 180 - g) < 25 && Math.hypot((p[0] - q[0]) * 110540, (p[1] - q[1]) * 111320 * Math.cos(p[0] * Math.PI / 180)) < 8 }));
/* fusion : le relevé du téléphone est complété ; en cas de désaccord, la valeur la plus prudente gagne */
function mergeFills(A, B) { const o = A.map(x => ({ ...x })); let nf = 0; const low = (x, y) => x == null ? y : y == null ? x : (x || 4.3) <= (y || 4.3) ? x : y, mn = (x, y) => x && y ? Math.min(x, y) : x || y || 0;
  for (const f of B || []) { const x = o.find(z => sameSpot(z, f)); if (!x) { o.push({ ...f, im: 1 }); nf++; continue } const h = low(x.h, f.h), w = mn(x.w, f.w), v = mn(x.v, f.v); if (h !== x.h || w !== (x.w || 0) || v !== (x.v || 0)) { x.h = h; x.w = w; x.v = v; x.im = 1; nf++ } } return { fills: o, nf } }
/* portions d'un trajet dont la vitesse n'est pas renseignée, regroupées par rue */
function noSpeed(net, R) { const o = []; for (const g of R.seg) { const e = net.edges[g.k]; if (e.rb || e.cl > 2 || isLink(e) || (e.sp && (g.d & 1 ? e.sp.r : e.sp.f)) || e.lim || (e.sp && e.sp.m)) continue; const l = o[o.length - 1]; if (l && l.name === e.name && g.from - l.b < 60) { l.b = g.to; l.n += g.to - g.from; l.ks.push(g.k) } else o.push({ name: e.name, a: g.from, b: g.to, n: g.to - g.from, ks: [g.k] }) } return o.filter(x => x.n >= 250).sort((a, b) => b.n - a.n).slice(0, 5).sort((a, b) => a.a - b.a) }
/* ---------- Zones de danger (radars signalés) ---------- */
/* longueur de la zone selon la voie : ville, route, autoroute ou voie rapide */
const zoneLen = e => isFast(e) ? 4000 : e.lim && e.lim <= 50 || !e.lim && e.cl > 1 ? 500 : 2000;
/* la zone est décalée au hasard autour du signalement : l'endroit exact n'est ni gardé, ni montré, ni exporté */
function makeZone(net, R, d, rnd, now) { const sg = R.seg.find(s => s.to >= d) || R.seg[R.seg.length - 1], e = net.edges[sg.k], l = zoneLen(e), a = d + (rnd - .5) * .7 * l - l / 2, p = []; for (let i = 0; i <= 8; i++) { const s = a + l * i / 8; if (s < 0 || s > R.L) continue; const q = posAt(R, s), [lat, lon] = net.ll(q.x, q.y); p.push([Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, Math.round(q.ang)]) }
  if (p.length < 2) for (const s of [Math.max(0, d - l / 8), Math.min(R.L, d + l / 8)]) { const q = posAt(R, s), [lat, lon] = net.ll(q.x, q.y); p.push([Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, Math.round(q.ang)]) }
  return { id: "z" + now, l, p, street: e.name || (e.gd && e.gd.r) || "", at: now } }
/* parties du trajet situées dans une zone, dans le bon sens de circulation */
function zonesOn(net, R, zones) { const o = []; for (const z of zones || []) { const m = []; for (const [lat, lon, h] of z.p) { const [x, y] = net.xy(lat, lon); if (!net.inside(lat, lon)) continue; const q = project(R.pts, x, y); if (q.d < 20 && Math.abs(adiff(posAt(R, q.s).ang, h)) < 60) m.push(q.s) } if (!m.length) continue; m.sort((a, b) => a - b); const g = z.l / 8; o.push({ id: z.id, l: z.l, a: Math.max(0, m[0] - g / 2), b: Math.min(R.L, Math.min(m[m.length - 1], m[0] + z.l * 1.5) + g / 2) }) } return o.sort((a, b) => a.a - b.a) }
/* fusion de deux listes : même zone = même sens et points communs ; on garde la plus récente */
const sameZone = (a, b) => a.id === b.id || a.p.some(p => b.p.some(q => Math.abs(adiff(p[2], q[2])) < 60 && Math.hypot((p[0] - q[0]) * 110540, (p[1] - q[1]) * 111320 * Math.cos(p[0] * Math.PI / 180)) < Math.min(a.l, b.l) / 12));
function mergeZones(A, B) { const o = A.slice(); let nz = 0; for (const z of B || []) { const i = o.findIndex(x => sameZone(x, z)); if (i < 0) { o.push(z); nz++ } else if (z.at > o[i].at) o[i] = { ...o[i], at: z.at } } return { zones: o, nz } }
/* le fichier vient de l'extérieur : on ne garde que ce qui est valide */
function readData(txt) { let j; try { j = JSON.parse(txt) } catch (_) { j = null } if (!j || j.app !== "lowroute") throw new Error("Ce fichier n'est pas un export Backroad."); if (j.v !== 1) throw new Error("Ce fichier vient d'une version plus récente de Backroad. Mettez l'appli à jour.");
  const num = (x, a, b) => typeof x === "number" && x >= a && x <= b, meas = {}; let bad = 0;
  for (const [k, h] of Object.entries(j.meas || {})) if (/^[nwu]\d+$/.test(k) && num(h, 1, 30)) meas[k] = h; else bad++;
  const add = (Array.isArray(j.add) ? j.add : []).filter(a => { const ok = a && /^u\d+$/.test(a.id) && [0, 1, 2, 3].includes(a.t) && num(a.lat, -90, 90) && num(a.lon, -180, 180); if (!ok) bad++; return ok }).map(a => ({ id: a.id, t: a.t, lat: a.lat, lon: a.lon, street: typeof a.street === "string" ? a.street.slice(0, 120) : "" }));
  const dz = (Array.isArray(j.dz) ? j.dz : []).filter(z => { const ok = z && /^z\d+$/.test(z.id) && num(z.l, 100, 5000) && num(z.at, 0, 1e14) && Array.isArray(z.p) && z.p.length > 0 && z.p.length < 12 && z.p.every(p => Array.isArray(p) && num(p[0], -90, 90) && num(p[1], -180, 180) && num(p[2], -360, 360)); if (!ok) bad++; return ok }).map(z => ({ id: z.id, l: z.l, p: z.p.map(p => [p[0], p[1], p[2]]), street: typeof z.street === "string" ? z.street.slice(0, 120) : "", at: z.at }));
  const pts = p => Array.isArray(p) && p.length > 0 && p.length <= 60 && p.every(p => Array.isArray(p) && num(p[0], -90, 90) && num(p[1], -180, 180) && num(p[2], -360, 360)), fi = (Array.isArray(j.fi) ? j.fi : []).filter(f => { const ok = f && /^f\d+$/.test(f.id) && pts(f.p) && (f.h == null || f.h === 0 || num(f.h, 1.5, 6)) && (!f.w || num(f.w, 1, 60)) && (!f.v || num(f.v, 5, 130)) && num(f.at, 0, 1e14); if (!ok) bad++; return ok }).map(f => ({ id: f.id, p: f.p.map(p => [p[0], p[1], p[2]]), h: f.h ?? null, w: f.w || 0, v: f.v || 0, street: typeof f.street === "string" ? f.street.slice(0, 120) : "", at: f.at }));
  return { meas, add, dz, fi, bad } }
/* fusion sans rien effacer ; theirs : en cas de hauteurs différentes, prendre celles du fichier */
function mergeData(meas, added, f, theirs) { const M = { ...meas }, A = added.slice(), same = new Map(); let nh = 0, nb = 0, diff = 0;
  for (const a of f.add) { if (A.some(b => b.id === a.id)) continue; /* même ralentisseur signalé sur les deux téléphones : moins de 25 m, même rue */
    const tw = A.find(b => norm(b.street || "") === norm(a.street) && Math.hypot((b.lat - a.lat) * 110540, (b.lon - a.lon) * 111320 * Math.cos(a.lat * Math.PI / 180)) < 25); if (tw) same.set(a.id, tw.id); else { A.push(a); nb++ } }
  for (const [k0, h] of Object.entries(f.meas)) { const k = same.get(k0) || k0; if (M[k] == null) { M[k] = h; nh++ } else if (M[k] !== h) { diff++; if (theirs) M[k] = h } }
  return { meas: M, added: A, nh, nb, diff } }

root.LR = { spotOf, spotSure, spotEdge, applyFills, mergeFills, noSpeed, zoneLen, makeZone, zonesOn, mergeZones, laneText, isFast, isLink, theRef, legal, speedLimit, limits, verdict, gates, audit, truckEv, truckRoute, HM, F1, CATS, placeQuery, parsePlaces, canon, words, rank, coords, packData, readData, mergeData, MODELS, MARGIN, TYPES, EST, RL, AVOID, OFF, risk, vehicle, heightOf, bboxOf, roadQuery, backQuery, parseRoads, parseBack, load, route, landmarks, nth, light, verb, NTH, posAt, judge, follow, norm, adiff, project };
if (typeof module !== "undefined") module.exports = root.LR;
})(typeof self !== "undefined" ? self : globalThis);
