// Macro ICE green-light alerts - runs on this PC every 5 minutes, uses no Claude and no credentials (read-only public endpoints).
// Tells you when a pair (or gold, silver, the dollar index, oil) NEWLY turns green with a Buy or Sell bias on the Trade readiness panel,
// and names any central bank decision or major release due in the next 24 hours so you know the risk before you act.
// Batch 54: also names a candlestick or market-maker read on a green Buy or Sell. 31 Dec 2026: these are INFO lines only (tested, no edge after
//           costs) and never a confirmation or caution; create alerts-no-patterns.txt (any content) to turn them off.
// Batch 66: the pop-up box shows the first three lines plus "+N more" (the phone and the log carry the full list), and the log records whether the phone service accepted each notice.
// Batch 64: WATCH notice when a pair closes outside the Asian range during London (a Type 1 M/W setup may form; not a trade call) and one London-open summary a day.
// Batch 67: NEAR GREEN notice (a pair one vote short of green on the Confluence board; London and New York morning, once per pair per day, max three listed) and a Sunday WEEK AHEAD notice (about 16:00 Trinidad time).
// Batch 67: CONFLUENCE GREEN notice when a pair turns green on the Confluence board (03:00-20:00 New York, weekdays, once per turn; same pair and side not repeated within 6 hours).
//           Create alerts-no-confgreen.txt (any content) to turn it off.
//           Create alerts-no-near.txt (any content) next to this script to turn the NEAR GREEN notices off.
// PULLBACK CANDIDATE (12 Dec 2026): a pair with a strong ICE-RULES-1.7 lean (|spread| >= 12, current data) whose short-term conditions
//           (Micro Bias, the Bias page's own reading) point the other way (5 or more). A candidate pullback entry, not a warning and not a
//           trade call - time it on your charts. Once per pair and side per New York day, weekdays 03:00-20:00 New York, watch list respected.
//           Create alerts-no-pullback.txt (any content) to turn it off.
// Output: Windows balloon notice, optional phone notice (ntfy), logs\alerts-YYYY-MM-DD.log, alerts-state.json.
// Batch 72: ALERTS_CLOUD=1 (set by the GitHub Actions copy that covers you while the PC is off) skips the Windows pop-ups and, before each phone notice, drops any line the phone topic already received in the last 2 hours (so the PC and the cloud copy never double-send).
// ALERTS_NO_NOTIFY=1 (dry run, used by test-alerts.mjs) sends nothing and also skips the PC-only side jobs (storage, syncs, rebuilds).
// Options:  --test  sends a test notice;  --list  prints what is green right now (no notice, state untouched).
// Optional files next to this script: alerts-watch.txt (one symbol per line; empty or missing = alert on everything),
//                                     alerts-no-popup.txt (create it, any content, to turn the pop-up box off and keep only the balloon / phone notice),
//                                     ntfy-topic.txt (one line, your private ntfy topic name, to get the same notice on your phone).
import {readFile,writeFile,appendFile,mkdir,rename,readdir,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {calSnapshot,appendSnapshots,writeReport} from './calibration.mjs';

const DIR=process.env.ALERTS_DIR||path.dirname(fileURLToPath(import.meta.url));
const BASE=(process.env.ALERTS_BASE||'https://macro-ice-production-nov10.jollywood513.chatgpt.site').replace(/\/$/,'');
const REPEAT_MS=6*3600000; // the same pair and direction is not announced again within 6 hours
const ASSET_DEFS=[['XAU','Gold'],['XAG','Silver'],['DXY','US Dollar Index'],['OIL','Oil']]; // yields are green/amber only, with no Buy or Sell, so they are not alerted

// ---- exact copies of the dashboard's Trade readiness rules (Batch 41 + 45 + 46) ----
// 31 Dec 2026 (user decision, after shadow-feeds/data/greenmacro-preregistration.md): the GREEN alert follows the Strong 1.7 call. The old
// gates (H1 and weekly reads present, timeframes not conflicted, no weekly-countertrend + H4 break against) delayed entries to the weaker,
// already-moved calls and skipped pullbacks; they are no longer part of the alert. A central bank decision within 24 hours still holds it
// back (currentGreens; counted amber in the London summary). Red = the data gate fails or there is no Strong call (the page reads No bias).
export function fxLight(r){
  if(!r.macro||!r.macro.eligible)return{color:'red'};
  return r.macro.bias==='Bullish'||r.macro.bias==='Bearish'?{color:'green'}:{color:'red',gaps:['bias']}; // no Strong call = red, as the page's No bias
}
export function assetLight(x){
  if(!x||x.score==null||x.confidence<40||x.coverage<60)return{color:'red'};
  if(x.confidence>=55&&x.coverage>=70&&x.bias!=='Balanced')return{color:'green'};
  return{color:'amber'};
}
export const word=bias=>bias==='Bullish'?'Buy':bias==='Bearish'?'Sell':null;
// 18 Dec 2026: gold status. A notice when gold's call changes (Buy / Sell / Balanced / No call), not only when it turns green. A move into Buy or Sell
// that is already a green alert is not repeated; a change within 2 hours of the last status notice is recorded but not announced (stops flip-flop near the +-8 line).
export function goldStatus(assets,prev,greens,first,watch,now){
  const g=(assets||[]).find(x=>x&&x.id==='XAU');
  const old=prev&&typeof prev==='object'?prev:null;
  if(!g||!Number.isFinite(g.score))return{line:null,status:old};
  const weak=!(g.confidence>=40)||!(g.coverage>=60);
  const st=weak?'No call':g.bias==='Bullish'?'Buy':g.bias==='Bearish'?'Sell':'Balanced';
  if(first||!old||old.s===st)return{line:null,status:old&&old.s===st?old:{s:st,at:now}};
  const next={s:st,at:now};
  if((st==='Buy'||st==='Sell')&&greens&&greens.Gold)return{line:null,status:next};
  if(watch&&watch.length&&!watch.some(w=>/^gold$/i.test(String(w).trim())))return{line:null,status:next};
  if(now-(Number(old.at)||0)<2*3600000)return{line:null,status:next};
  return{line:'GOLD STATUS: '+st+' (score '+Number(g.score).toFixed(1)+', was '+old.s+')'+(weak?' - evidence too thin for a call':st==='Balanced'?' - no Buy or Sell':''),status:next};
}

// 28 Dec 2026: gold daily summary. One plain line per New York weekday, on the first run at or after 08:00 New York, whatever gold's status is, so a quiet day still says where gold stands.
// Silent on the first run, skipped when a gold status change is already announced in the same run, and honours alerts-watch.txt.
export function goldDaily(assets,prevDay,np,first,watch,statusSent){
  const done=prevDay||null;
  if(first||!np||np.h<8||np.dow==='Sat'||np.dow==='Sun'||done===np.date)return{line:null,day:done};
  const g=(assets||[]).find(x=>x&&x.id==='XAU');
  if(!g||!Number.isFinite(g.score))return{line:null,day:done};
  if(watch&&watch.length&&!watch.some(w=>/^gold$/i.test(String(w).trim())))return{line:null,day:np.date};
  if(statusSent)return{line:null,day:np.date};
  const weak=!(g.confidence>=40)||!(g.coverage>=60);
  const st=weak?'No call':g.bias==='Bullish'?'Buy':g.bias==='Bearish'?'Sell':'Balanced';
  return{line:'GOLD DAILY: '+st+' (score '+Number(g.score).toFixed(1)+'; Buy needs 58 or more, Sell 42 or less) - confidence '+(Number.isFinite(g.confidence)?Math.round(g.confidence):'n/a')+', coverage '+(Number.isFinite(g.coverage)?Math.round(g.coverage)+'%':'n/a')+(weak?' - evidence too thin for a call':''),day:np.date};
}

// ---- event risk (same rule as the dashboard's Batch 44) ----
const CENTRAL=/(interest|policy|funds|cash|refinancing|bank) rate|rate statement|rate decision|monetary policy|fomc|press conference|\bmpc\b|official cash rate|speaks/i;
const NAMES={policy:'central bank decision',inflation:'CPI',growth:'GDP',jobs:'jobs report'};
export function eventRisk(ccys,now,hours,calendar,evidence){
  const want=new Set((ccys||[]).filter(Boolean)),end=now+hours*3600000,grace=15*60000,list=[];
  const calOk=!!calendar&&Array.isArray(calendar.events)&&Number.isFinite(Date.parse(calendar.retrievedAt))&&now-Date.parse(calendar.retrievedAt)<=24*3600000;
  if(calOk)for(const e of calendar.events){
    if(!want.has(e.country)||!/^high$/i.test(e.impact||''))continue;
    const t=Date.parse(e.date);if(!Number.isFinite(t)||t<now-grace||t>end)continue;
    list.push({ccy:e.country,title:e.title,at:t,approx:false,kind:CENTRAL.test(e.title||'')?'central bank':'release'});
  }
  for(const r of evidence||[]){
    if(!want.has(r.ccy)||!NAMES[r.indicator])continue;
    const title=NAMES[r.indicator],kind=r.indicator==='policy'?'central bank':'release',exact=Date.parse(r.expectedReleaseAt);
    if(Number.isFinite(exact)){
      if(exact<now-grace||exact>end)continue;
      if(list.some(x=>x.ccy===r.ccy&&Math.abs(x.at-exact)<=3*3600000&&(x.kind===kind||kind==='release')))continue;
      list.push({ccy:r.ccy,title,at:exact,approx:false,kind});continue;
    }
    const day=/^\d{4}-\d{2}-\d{2}$/.test(String(r.nextReleaseDate||''))?r.nextReleaseDate:null;if(!day)continue;
    const start=Date.parse(day+'T00:00:00Z'),stop=start+86400000;
    if(stop<=now||start>end)continue;
    if(list.some(x=>x.ccy===r.ccy&&new Date(x.at).toISOString().slice(0,10)===day&&(x.kind===kind||kind==='release')))continue;
    list.push({ccy:r.ccy,title,at:Math.max(start,now),approx:true,day,kind});
  }
  list.sort((p,q)=>p.at-q.at);
  return {events:list};
}
export function eventIn(e,now){
  if(e.approx)return(e.day===new Date(now).toISOString().slice(0,10)?'today':'tomorrow');
  const m=Math.ceil((e.at-now)/60000);
  return m<=0?'now':m<60?m+'m':Math.floor(m/60)+'h '+m%60+'m';
}

// ---- what is green right now ----
// Batch 46: a central bank decision (not a speech) for either currency within 24 hours keeps a pair out of green until it has passed
export function decisionAhead(ccys,now,calendar,evidence){
  return eventRisk(ccys,now,24,calendar,evidence).events.find(e=>e.kind==='central bank'&&!/speaks/i.test(e.title||''));
}
export function currentGreens(rows,assets,calendar,evidence,now){
  const out={};
  for(const r of rows||[]){
    const l=fxLight(r);if(l.color!=='green')continue;
    const ccys=[r.symbol.slice(0,3),r.symbol.slice(3,6)];
    if(now!=null&&decisionAhead(ccys,now,calendar,evidence||[]))continue;
    out[r.symbol]={dir:word(r.macro.bias),ccys};
  }
  for(const [id,label] of ASSET_DEFS){
    const a=(assets||[]).find(x=>x.id===id);
    if(a&&assetLight(a).color==='green')out[label]={dir:word(a.bias),ccys:['USD']};
  }
  return out;
}
// decides which greens are news: new green, or green with a changed direction, and not repeated inside REPEAT_MS
export function newAlerts(greens,prev,now,watch){
  const fresh=[],notified={...(prev.notified||{})};
  for(const [key,g] of Object.entries(greens)){
    if(watch&&watch.length&&!watch.includes(key))continue;
    if(!g.dir)continue;
    const was=prev.lights&&prev.lights[key];
    if(was&&was.dir===g.dir)continue;
    const last=notified[key];
    if(last&&last.dir===g.dir&&now-last.at<REPEAT_MS)continue;
    fresh.push({key,...g});notified[key]={dir:g.dir,at:now};
  }
  return {fresh,notified};
}
// Batch 47: exit alerts (a green that is no longer green) and a 60-minute heads-up before a central bank decision
const ccysOf=k=>/^[A-Z]{6}$/.test(k)?[k.slice(0,3),k.slice(3,6)]:['USD'];
// 31 Dec 2026: the exit notice says why (user request): the edge fell under 12 (Moderate lean or no call, with the value), the call
// reversed, or the data gate failed. A central bank decision ahead is still named first.
export function exitReason(k,row,prevDir){
  const m=row&&row.macro;if(!m)return 'its rules are no longer met, check the dashboard';
  if(!m.eligible)return 'the data gate failed'+(m.gateReason?' ('+m.gateReason+')':'')+'; the call is withheld until the data is current';
  if(!Number.isFinite(m.score))return 'the 1.7 edge is unavailable, check the dashboard';
  const v=(m.score>0?'+':'')+m.score.toFixed(1),was=prevDir==='Buy'?1:prevDir==='Sell'?-1:0,side=m.score>0?1:m.score<0?-1:0;
  if(Math.abs(m.score)>=12&&was&&side===-was)return 'the 1.7 call reversed (edge now '+v+')';
  if(Math.abs(m.score)<12)return 'the 1.7 edge fell to '+v+' ('+(Math.abs(m.score)>=7&&side===was?'now a Moderate lean, under the Strong 12':Math.abs(m.score)>=7?'a Moderate lean the other way':'no call, under 7')+')';
  return 'its rules are no longer met, check the dashboard';
}
// 31 Dec 2026: an exit is confirmed only when the pair is still not green on a later run at least 4 minutes on. A one-run drop (a reading
// taken while the dashboard was redeploying sent false 'no longer GREEN' notices at 12:03Z) is ignored. Returns the pairs to announce now,
// the pairs still waiting, and the lights to keep (a waiting pair stays in the remembered lights so the next run compares again).
export function confirmExits(prevLights,greens,pending,now){
  const announce={},wait={},keep={};
  for(const [k,v] of Object.entries(prevLights||{})){
    if(greens[k])continue;
    const t=pending&&pending[k];
    if(Number.isFinite(t)&&now-t>=4*60000)announce[k]=v;else{wait[k]=Number.isFinite(t)?t:now;keep[k]=v;}
  }
  return {announce,wait,keep};
}
export const STALE_GATE=/^(Saved macro assessment (is )?(outside (the )?(verified readiness )?freshness window|overdue)|Surprise data stale beyond 3 hours)/i; // Batch 408: the 1.7 data-age gate (PC asleep) also holds // only the saved-assessment age gate; an input gate such as 'AUD: CPI stale' is a real exit
export function holdStaleExits(cx,rows){
  const held=[];
  for(const [k,v] of Object.entries(cx.announce||{})){
    const row=(rows||[]).find(r=>r&&r.symbol===k),m=row&&row.macro;
    if(m&&m.eligible===false&&STALE_GATE.test(m.gateReason||'')){delete cx.announce[k];cx.keep[k]=v;cx.wait[k]=now0(cx,k);held.push(k);}
  }
  return held;
}
function now0(cx,k){return cx.pendingAt&&cx.pendingAt[k]||Date.now();}
export function exitAlerts(prevLights,greens,now,calendar,evidence,watch,rows){
  const out=[];
  for(const k of Object.keys(prevLights||{})){
    if(greens[k]||(watch&&watch.length&&!watch.includes(k)))continue;
    const d=decisionAhead(ccysOf(k),now,calendar,evidence||[]);
    const row=/^[A-Z]{6}$/.test(k)?(rows||[]).find(r=>r&&r.symbol===k):null;
    out.push(k+' is no longer GREEN — '+(d?'central bank decision ahead: '+d.ccy+' '+(d.approx?eventIn(d,now):'in '+eventIn(d,now)):row?exitReason(k,row,prevLights[k]&&prevLights[k].dir):'its rules are no longer met, check the dashboard'));
  }
  return out;
}
export function headsUp(ccys,now,calendar,evidence,sent){
  const out=[],keys={};
  for(const e of eventRisk(ccys,now,1,calendar,evidence||[]).events){
    if(e.kind!=='central bank'||e.approx||/speaks/i.test(e.title||'')||e.at<now)continue;
    const key=e.ccy+'|'+e.at;if(sent&&sent[key])continue;
    keys[key]=now;out.push('HEADS-UP: '+e.ccy+' '+e.title+' in '+eventIn(e,now)+' — expect a price spike');
  }
  return {lines:out,keys};
}
// Batch 49: warns when an open MT5 position is on the opposite side of the dashboard's current bias for that pair (announced once until it clears)
export function positionAlerts(positions,rows,prevAgainst){
  const against={},lines=[];
  for(const p of positions||[]){
    const r=(rows||[]).find(x=>x.symbol===p.sym);if(!r||!r.macro||!r.macro.eligible)continue;
    const bias=r.macro.bias,want=p.type==='buy'?'Bullish':'Bearish';
    if((bias==='Bullish'||bias==='Bearish')&&bias!==want){
      const key=p.sym+'|'+p.type;
      if(against[key])continue;
      against[key]=1;
      if(!prevAgainst||!prevAgainst[key])lines.push('OPEN '+p.sym+' '+p.type.toUpperCase()+': the dashboard bias is now '+bias+(p.sl==null?' (and this position has no stop)':''));
    }
  }
  return {lines,against};
}
async function latestPositions(now){
  try{
    const dir=path.join(DIR,'trade-reports'),files=(await readdir(dir)).filter(f=>/^ReportTrade-.*\.xlsx$/i.test(f));
    let best=null;for(const f of files){const s=await stat(path.join(dir,f));if(!best||s.mtimeMs>best.m)best={f,m:s.mtimeMs};}
    if(!best||now-best.m>48*3600000)return null;
    const lib=await import(pathToFileURL(path.join(DIR,'positions-lib.mjs')).href);
    return lib.readOpen(path.join(dir,best.f));
  }catch{return null;}
}
// Batch 54: pattern confirmation and WAIT / CAUTION alerts. Needs the dashboard to carry Batch 54 (patterns in /api/ice/research); without it nothing here fires.
const DIRECTIONAL=b=>b==='Bullish'||b==='Bearish';
export function patternReads(sym,research){
  const reads=[];if(!research)return reads;
  const add=(tf,label,bias,at)=>{if(DIRECTIONAL(bias))reads.push({tf,label,bias,id:[sym,tf,label,bias,at||''].join('|')});};
  const d=research.patternsD1&&research.patternsD1[sym];
  if(d){
    for(const p of d.patterns||[])if(p.barsAgo===0)add('D1',p.name,p.bias,p.end);
    if(d.pushes&&DIRECTIONAL(d.pushes.bias))add('D1','3 pushes '+(d.pushes.bias==='Bearish'?'up':'down')+' (reversal due)',d.pushes.bias,'');
    if(d.sweep&&d.sweep.barsAgo===0)add('D1','stop hunt '+d.sweep.side.toLowerCase(),d.sweep.bias,String(d.sweep.level));
  }
  for(const s of research.structures||[]){
    if(s.symbol!==sym||!Array.isArray(s.patterns))continue;
    if(s.timeframe==='H4'){
      for(const p of s.patterns)if(p.barsAgo===0)add('H4',p.name,p.bias,p.end);
      const m=s.mm;if(m){
        if(m.pushes&&DIRECTIONAL(m.pushes.bias))add('H4','3 pushes '+(m.pushes.bias==='Bearish'?'up':'down')+' (reversal due)',m.pushes.bias,'');
        if(m.sweep&&m.sweep.barsAgo===0)add('H4','stop hunt '+m.sweep.side.toLowerCase(),m.sweep.bias,String(m.sweep.level));
      }
    }
    if(s.timeframe==='H1'&&s.mm&&s.mm.session&&s.mm.session.mw&&/^Confirmed/.test(s.mm.session.mw.state)){const w=s.mm.session.mw;add('H1',w.shape+' pattern '+w.type.split(' (')[0]+' confirmed',w.bias,String(w.neckline));}
  }
  return reads;
}
export function patternAlerts(greens,research,prevPats,now){
  const pats={},lines=[];
  if(existsSync(path.join(DIR,'alerts-no-patterns.txt')))return {lines,pats:prevPats||{}};
  for(const [id,t] of Object.entries(prevPats||{}))if(now-t<72*3600000)pats[id]=t;
  for(const [key,g] of Object.entries(greens||{})){
    if(!/^[A-Z]{6}$/.test(key)||!g.dir)continue;
    const macro=g.dir==='Buy'?'Bullish':'Bearish',side=g.dir.toUpperCase();
    for(const r of patternReads(key,research)){
      if(pats[r.id])continue;
      pats[r.id]=now;
      lines.push('INFO: '+key+' GREEN '+side+' — '+r.tf+' '+r.label+' '+(r.bias===macro?'agrees':'points the other way ('+r.bias.toLowerCase()+')')+'. Tested 2019-26: no edge after costs, does not change the light');
    }
  }
  return {lines:lines.slice(0,6),pats};
}
// Batch 64: New York clock helper, Asian-range break watch and the London-open summary (both are information only, never trade calls and never change a light)
export function nyParts(now){
  const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour12:false}).formatToParts(new Date(now)),g=t=>f.find(x=>x.type===t).value;
  let h=Number(g('hour'));if(h===24)h=0;
  return{h,m:Number(g('minute')),date:g('year')+'-'+g('month')+'-'+g('day'),dow:g('weekday')};
}
export function asianBreakAlerts(research,now,prevBreaks,watch){
  const lines=[],breaks={};
  for(const [id,t] of Object.entries(prevBreaks||{}))if(now-t<36*3600000)breaks[id]=t;
  const date=nyParts(now).date,fresh=[];
  for(const s of (research&&research.structures)||[]){
    if(s.timeframe!=='H1'||s.fresh===false||!s.mm||!s.mm.session||!s.mm.session.asia||s.mm.session.session!=='London')continue;
    if(watch&&watch.length&&!watch.includes(s.symbol))continue;
    const a=s.mm.session.asia,c=s.lastClose;if(!(c>0)||!(a.high>a.low))continue;
    const side=c>a.high?'high':c<a.low?'low':null;if(!side)continue;
    const id=s.symbol+'|'+date+'|'+side;if(breaks[id])continue;
    breaks[id]=now;fresh.push('WATCH: '+s.symbol+' closed '+(side==='high'?'above':'below')+' the Asian range '+side+' ('+(side==='high'?a.high:a.low)+') in London. Information only: tested 2019-26, M/W setups and London stop-hunt reversals lost money after costs.');
  }
  lines.push(...fresh.slice(0,4));if(fresh.length>4)lines.push('WATCH: '+(fresh.length-4)+' more pairs closed outside the Asian range — see the dashboard');
  return {lines,breaks};
}
export function londonSummary(rows,research,calendar,evidence,now,prevDay){
  const p=nyParts(now);
  if(p.h<3||p.h>=5||prevDay===p.date)return null;
  let green=[],amber=0,red=0;
  for(const r of rows||[]){const l=fxLight(r);
    if(l.color==='green'&&!decisionAhead([r.symbol.slice(0,3),r.symbol.slice(3,6)],now,calendar,evidence||[]))green.push(r.symbol+' '+String(word(r.macro.bias)||'').toUpperCase());
    else if(l.color==='red')red++;else amber++;}
  const lines=['LONDON OPEN SUMMARY: '+green.length+' green'+(green.length?' ('+green.slice(0,6).join(', ')+(green.length>6?', …':'')+')':'')+', '+amber+' amber, '+red+' red (Trade readiness lights).'];
  const mw=[];for(const s of (research&&research.structures)||[]){if(s.timeframe==='H1'&&s.mm&&s.mm.session&&s.mm.session.mw)mw.push({sym:s.symbol,...s.mm.session.mw});}
  if(mw.length){const conf=mw.filter(w=>/^Confirmed/.test(w.state));
    lines.push('M/W patterns tracked: '+mw.length+', '+conf.length+' confirmed'+(conf.length?' ('+conf.slice(0,3).map(w=>w.sym+' '+w.shape+' '+String(w.type).split(' (')[0]+(w.score!=null?', '+w.score+' of 5 checks':'')).join('; ')+')':'')+'. Reference only.');}
  const ev=eventRisk(['USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD'],now,12,calendar,evidence||[]).events;
  if(ev.length)lines.push('Event risk next 12h: '+ev.slice(0,4).map(e=>e.ccy+' '+e.title+' '+(e.approx?eventIn(e,now):'in '+eventIn(e,now))).join('; ')+'.');
  return {lines,day:p.date};
}
// Batch 67: the Confluence board's six votes, ported line for line from the dashboard page, so a phone notice can say a pair is ONE VOTE SHORT of green.
// A test (test-alerts.mjs) runs the dashboard's own code against this one on the same inputs and requires identical results. Information only; never a trade call.
export function cotMapFrom(workspaceEvidence,fredSaved){
  const m={},ev=workspaceEvidence&&workspaceEvidence.cot;
  if(Array.isArray(ev))for(const r of ev)if(r&&r.last&&Number.isFinite(r.last.v))m[r.ccy]={net:r.last.v,change:Number.isFinite(r.change)?r.change:null,pct:Number.isFinite(r.percentile)?r.percentile:null};
  const c=fredSaved&&fredSaved.cot&&fredSaved.cot.rows;if(c)for(const k of Object.keys(c))if(!m[k]&&c[k]&&Number.isFinite(c[k].netPct))m[k]={net:c[k].netPct,change:null,pct:null};
  return m;
}
export function confluenceRow(row,ctx){
  const R=ctx.research||{},cot=ctx.cot||{},now=ctx.now,sym=row.symbol,base=sym.slice(0,3),quote=sym.slice(3,6),sg=b=>b==='Bullish'?1:b==='Bearish'?-1:0;
  const inp=[],add=(key,label,vote)=>inp.push({key,label,vote});
  add('macro','Macro (ICE)',row.macro&&row.macro.eligible?sg(row.macro.bias):0);
  add('weekly','Weekly trend',row.weekly&&row.weekly.ok?(row.weekly.direction==='Higher'?1:row.weekly.direction==='Lower'?-1:0):0);
  const h4=(R.structures||[]).find(s=>s.symbol===sym&&s.timeframe==='H4'&&s.fresh);
  let pv=0;
  if(h4)pv=h4.direction==='Upward range break'?1:h4.direction==='Downward range break'?-1:0;
  else if(row.tactical&&row.tactical.ok&&Number.isFinite(row.tactical.value)&&Math.abs(row.tactical.value)>0)pv=row.tactical.value>0?1:-1;
  add('price','Price action',pv);
  // Dashboard Batches 370-372 (31 Dec 2026): candlestick patterns, stop hunts and every market-maker read tested with no edge after
  // costs, so they no longer vote. Four voting inputs (macro, weekly, price, COT); the bar is all available but one, never fewer than 3.
  /* no longer voting - kept for reference:
  let cs=0;const w={D1:3,H4:2,H1:1},pl=[],d1=R.patternsD1&&R.patternsD1[sym];
  if(d1&&Array.isArray(d1.patterns))for(const p of d1.patterns)pl.push({tf:'D1',p});
  for(const s of R.structures||[])if(s.symbol===sym&&(s.timeframe==='H4'||s.timeframe==='H1')&&Array.isArray(s.patterns))for(const p of s.patterns)pl.push({tf:s.timeframe,p});
  pl.filter(x=>x.p.barsAgo===0&&(x.p.bias==='Bullish'||x.p.bias==='Bearish')).forEach(x=>{cs+=sg(x.p.bias)*(w[x.tf]||1)*(x.p.strong?1.5:1);});
  add('candle','Candlestick patterns',cs>0?1:cs<0?-1:0);
  let mm=0;const mmAdd=b=>{const v=sg(b);if(v)mm+=v;};
  for(const s of R.structures||[])if(s.symbol===sym&&s.mm&&(s.timeframe==='H1'||s.timeframe==='H4')){const m=s.mm;
    if(m.session&&m.session.mw)mmAdd(m.session.mw.bias);
    if(m.pushes&&m.pushes.bias&&m.pushes.bias!=='None')mmAdd(m.pushes.bias);
    if(m.wedge)mmAdd(m.wedge.bias);if(m.sweep)mmAdd(m.sweep.bias);if(m.reset)mmAdd(m.reset.bias);}
  const d1b=R.patternsD1&&R.patternsD1[sym];
  if(d1b){if(d1b.pushes&&d1b.pushes.bias&&d1b.pushes.bias!=='None')mmAdd(d1b.pushes.bias);if(d1b.sweep)mmAdd(d1b.sweep.bias);if(d1b.reset)mmAdd(d1b.reset.bias);if(d1b.weekly)mmAdd(d1b.weekly.bias);}
  add('mm','Market-maker cycle',mm>0?1:mm<0?-1:0);
  */
  const ca=cot[base],cb=cot[quote],lean=c=>c&&Math.abs(c.net)>=5?(c.net>0?1:-1):0;
  let cv=lean(ca)-lean(cb);cv=cv>0?1:cv<0?-1:0;
  const crowd=(c,dirn)=>c&&c.pct!==null&&((dirn>0&&c.pct>=90)||(dirn<0&&c.pct<=10));
  if(cv>0&&crowd(ca,1))cv=0;if(cv<0&&crowd(ca,-1))cv=0;
  add('cot','Positioning (COT)',cv);
  const naN=(ca||cb?0:1)+(row.weekly&&row.weekly.ok?0:1)+(h4||(row.tactical&&row.tactical.ok)?0:1);
  inp.forEach(x=>{x.na=(x.key==='cot'&&!(ca||cb))||(x.key==='weekly'&&!(row.weekly&&row.weekly.ok))||(x.key==='price'&&!h4&&!(row.tactical&&row.tactical.ok));});
  const avail=4-naN,need=Math.max(3,avail-1);
  // Dashboard Batch 390 (31 Dec 2026, user decision after the pre-registered test shadow-feeds/data/greenmacro-preregistration.md): the light
  // follows the Strong 1.7 call. Weekly / price / COT are timing context only (tdir = their own majority); they never make or block a green.
  const mb=inp[0].vote,ms=row.macro&&row.macro.eligible&&Number.isFinite(row.macro.score)?row.macro.score:null,mod=!mb&&ms!==null&&Math.abs(ms)>=7?(ms>0?1:-1):0;
  const tv=inp.filter(x=>x.key!=='macro'),tb=tv.filter(x=>x.vote>0).length,ts=tv.filter(x=>x.vote<0).length,tdir=tb>ts?1:ts>tb?-1:0;
  const bull=inp.filter(x=>x.vote>0).length,bear=inp.filter(x=>x.vote<0).length,dir=mb||mod;
  const forN=dir>0?bull:dir<0?bear:0,againstN=dir>0?bear:dir<0?bull:0,tFor=dir?tv.filter(x=>x.vote===dir).length:0,tAgainst=dir?tv.filter(x=>x.vote===-dir).length:0;
  const evs=eventRisk([base,quote],now,24,ctx.calendar,ctx.evidence||[]).events,high=evs.some(e=>e.kind==='central bank'||e.at-now<=4*3600000);
  const ev={level:evs.length?(high?'high':'watch'):'none'};
  const atr=h4?h4.atr14:null,px=h4&&h4.lastClose>0?h4.lastClose:null;
  let qr='na';
  const MAJ=['USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD'];
  if(dir&&atr>0&&px&&MAJ.includes(base)&&MAJ.includes(quote)){const pip=quote==='JPY'?0.01:0.0001,p=px/pip,below=Math.floor(p/250+1e-9)*250,above=below+250,next=dir>0?above:(Math.ceil(p/250-1e-9)-1)*250,away=Math.abs(next-p),r=away/(atr/pip);qr=r>=3?'room':r>=1.5?'some':'blocked';}
  let call='AVOID';
  if(!(row.macro&&row.macro.eligible))call='AVOID';
  else if(!mb)call=mod?'WAIT':'AVOID';
  else call=ev.level!=='high'&&qr!=='blocked'?'TRADE':'WAIT';
  return{symbol:sym,call,light:call==='TRADE'?'green':call==='WAIT'?'amber':'red',dir,tdir,tFor,tAgainst,tAvail:tv.filter(x=>!x.na).length,score:ms,forN,againstN,avail,need};
}
export function confluenceGreenAlerts(rows,ctx,prevLast,prevNotified,watch,off){
  const lines=[],now=ctx.now,p=nyParts(now),last={},notified={};
  for(const [k,v] of Object.entries(prevLast||{}))if(v&&now-v.at<20*3600000)last[k]=v;
  for(const [k,t] of Object.entries(prevNotified||{}))if(now-t<36*3600000)notified[k]=t;
  if(off||p.h<3||p.h>=20||p.dow==='Sat'||p.dow==='Sun'||(p.dow==='Fri'&&p.h>=17))return {lines,last,notified};
  const cur={},fresh=[];
  for(const r of rows||[]){
    if(watch&&watch.length&&!watch.includes(r.symbol))continue;
    let c;try{c=confluenceRow(r,ctx);}catch(e){continue;}
    if(c.call!=='TRADE')continue;
    cur[c.symbol]={dir:c.dir,at:now};
    const id=c.symbol+'|'+(c.dir>0?'Buy':'Sell'),was=last[c.symbol]&&last[c.symbol].dir===c.dir;
    if(was||(notified[id]&&now-notified[id]<6*3600000))continue;
    notified[id]=now;fresh.push('CONFLUENCE GREEN: '+c.symbol+' '+(c.dir>0?'BUY':'SELL')+' (Strong 1.7 call'+(c.score!==null?' '+(c.score>0?'+':'')+c.score.toFixed(1):'')+'; event risk and quarter room clear; timing context '+c.tFor+' of '+c.tAvail+' agree). Check the dashboard before acting. Research support, not advice.');
  }
  // 1 Jan 2027: a pair out only because the saved assessment is stale (PC asleep) keeps its memory; otherwise it is announced again
  // as new when the data returns (AUDNZD/EURAUD CONFLUENCE GREEN re-sent 15:58Z after the overnight sleep). The 20 h expiry still applies.
  for(const k of Object.keys(last)){const row=(rows||[]).find(r=>r&&r.symbol===k),m=row&&row.macro;
    if(!cur[k]&&row&&!(m&&m.eligible===false&&STALE_GATE.test(m.gateReason||'')))delete last[k];}
  Object.assign(last,cur);
  lines.push(...fresh.slice(0,3));if(fresh.length>3)lines.push('CONFLUENCE GREEN: '+(fresh.length-3)+' more pairs turned green - see the Confluence board');
  return {lines,last,notified};
}
// 31 Dec 2026 (user decision, after shadow-feeds/data/earlycall-preregistration.md): EARLY CALL when a pair's 1.7 edge reaches 7 after at
// least 10 stored daily rows without 7 or more on that side. Blind 2022-26: entering there made +71.9 bp over 60 days (59.1% right, 701
// starts) vs +40.6 bp (54.1%) at the Strong call; the difference is not proven (t 1.4). Sent 03:00-20:00 New York on weekdays (not after the
// Friday close); a start found up to 3 days late (overnight, weekend) is still sent once. One notice per pair and side per 14 days.
export function earlyCallAlerts(rows,hist,prevEc,watch,off,now,active){
  const lines=[],ec={},p=nyParts(now),today=new Date(now).toISOString().slice(0,10);
  for(const [k,t] of Object.entries(prevEc||{}))if(now-t<14*86400000)ec[k]=t;
  if(off||p.h<3||p.h>=20||p.dow==='Sat'||p.dow==='Sun'||(p.dow==='Fri'&&p.h>=17))return {lines,ec};
  const H=(hist&&Array.isArray(hist.rows)?hist.rows:[]).filter(r=>r&&r.date<today&&r.pairs).sort((a,b)=>a.date<b.date?-1:1);
  const val=(r,sym)=>{const v=r.pairs[sym];if(Number.isFinite(v))return v;const w=r.pairs[sym.slice(3)+sym.slice(0,3)];return Number.isFinite(w)?-w:null;};
  const fresh=[];
  for(const r of rows||[]){
    const m=r.macro||{},sym=r.symbol;
    if(!m.eligible||!Number.isFinite(m.score)||Math.abs(m.score)<7||(watch&&watch.length&&!watch.includes(sym)))continue;
    const side=m.score>0?1:-1,key=sym+'|'+(side>0?'Buy':'Sell');if(ec[key])continue;
    const v=H.map(x=>val(x,sym));let k=v.length;while(k>0&&v[k-1]!==null&&side*v[k-1]>=7)k--;   // the current run of 7+ rows before today
    const run=v.length-k,before=v.slice(Math.max(0,k-10),k);
    if(before.length<10||before.some(x=>x===null||side*x>=7))continue;            // needs 10 earlier rows, none at 7+ on this side
    const start=run?H[k].date:today;if((Date.parse(today)-Date.parse(start))/86400000>3)continue;
    ec[key]=now;if(active)active[key]={at:now,score:Number(m.score.toFixed(2))};fresh.push('EARLY CALL: '+sym+' '+(side>0?'BUY':'SELL')+' - the 1.7 edge reached '+(m.score>0?'+':'')+m.score.toFixed(1)+' (7 or more for the first time in 10 trading days'+(run?', since '+start:'')+'). Tested 2022-26: entering here made +71.9 bp over 60 days (59% right) vs +40.6 bp at the Strong call (12); not proven better. Research support, not advice.');
  }
  lines.push(...fresh.slice(0,3));if(fresh.length>3)lines.push('EARLY CALL: '+(fresh.length-3)+' more pairs - see the Confluence board (amber, Moderate)');
  return {lines,ec};
}
// 31 Dec 2026 (user request): EARLY CALL ENDED when a pair sent as an EARLY CALL falls back under 7 on that side, reverses, or fails the
// data gate. A pair that went on to a Strong call (12 or more) is dropped silently: the GREEN alert covers it from there. Any market hour.
export function earlyCallExits(rows,active,watch,now){
  const lines=[],keep={};
  for(const [key,a] of Object.entries(active||{})){
    const [sym,dirW]=key.split('|'),side=dirW==='Buy'?1:-1,r=(rows||[]).find(x=>x&&x.symbol===sym),m=r&&r.macro;
    if(!r){keep[key]=a;continue;} // pair not in this reading: keep it
    if(m&&m.eligible===false&&STALE_GATE.test(m.gateReason||'')){keep[key]=a;continue;} // 1 Jan 2027: stale saved assessment (PC asleep): keep, not ended
    if(m&&m.eligible&&Number.isFinite(m.score)&&side*m.score>=12)continue; // now a Strong call: the GREEN alert takes over
    if(m&&m.eligible&&Number.isFinite(m.score)&&side*m.score>=7){keep[key]=a;continue;}
    if(watch&&watch.length&&!watch.includes(sym))continue;
    const v=m&&Number.isFinite(m.score)?(m.score>0?'+':'')+m.score.toFixed(1):null,since=a&&a.at?new Date(a.at).toISOString().slice(0,10):null,from=a&&Number.isFinite(a.score)?(a.score>0?'+':'')+a.score.toFixed(1):null;
    lines.push('EARLY CALL ENDED: '+sym+' '+dirW.toUpperCase()+' - '+(!m||!m.eligible?'the data gate failed'+(m&&m.gateReason?' ('+m.gateReason+')':''):v===null?'the 1.7 edge is unavailable':side*m.score<=-7?'the 1.7 edge reversed to '+v:'the 1.7 edge is back to '+v+' (under 7)')+(since?' since the early call on '+since+(from?' at '+from:''):'')+'. Research support, not advice.');
  }
  return {lines,active:keep};
}
export function weeklyOutlook(rows,calendar,evidence,now,prevDay){
  const p=nyParts(now);
  if(p.dow!=='Sun'||p.h<15||p.h>=19||prevDay===p.date)return null;
  const AST=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'America/Port_of_Spain',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(t))+' AST';
  const end=now+6.5*86400000,ev=[];
  if(calendar&&Array.isArray(calendar.events))for(const e of calendar.events){
    if(!/^high$/i.test(e.impact||''))continue;const t=Date.parse(e.date);if(!Number.isFinite(t)||t<now||t>end)continue;
    ev.push({t,ccy:e.country,title:e.title,cb:CENTRAL.test(e.title||'')});}
  ev.sort((a,b)=>a.t-b.t);
  const lines=['WEEK AHEAD (Trade readiness and macro bias, reference only):'];
  const cb=ev.filter(e=>e.cb).slice(0,6),dt=ev.filter(e=>!e.cb).slice(0,6);
  lines.push(cb.length?'Central bank events: '+cb.map(e=>e.ccy+' '+e.title+' '+AST(e.t)).join('; ')+'.':'Central bank events: none in the calendar.');
  lines.push(dt.length?'High-impact data: '+dt.map(e=>e.ccy+' '+e.title+' '+AST(e.t)).join('; ')+(ev.filter(e=>!e.cb).length>6?' (+'+(ev.filter(e=>!e.cb).length-6)+' more)':'')+'.':'High-impact data: none in the calendar.');
  const bull=[],bear=[];for(const r of rows||[]){if(!(r.macro&&r.macro.eligible))continue;if(r.macro.bias==='Bullish')bull.push(r.symbol);else if(r.macro.bias==='Bearish')bear.push(r.symbol);}
  lines.push('Macro bias: '+(bull.length?'Buy lean '+bull.join(', '):'no Buy lean')+'; '+(bear.length?'Sell lean '+bear.join(', '):'no Sell lean')+'.');
  const blocked={};for(const r of rows||[])if(r.macro&&!r.macro.eligible&&r.macro.gateReason)blocked[r.macro.gateReason]=(blocked[r.macro.gateReason]||0)+1;
  const bl=Object.entries(blocked);if(bl.length)lines.push('Data-blocked: '+bl.map(([k,n])=>k+' ('+n+' pairs)').join('; ')+'.');
  return {lines,day:p.date};
}
// ---- PULLBACK CANDIDATE: strong 1.7 lean, short-term conditions the other way (the Bias page's own rules) ----
const PB_W={endogenous:35,centralBank:20,exogenous:20,cot:15,volatility:10};
export function pbWay(v,t){if(!Number.isFinite(v))return 0;const x=Math.round(v*100)/100,y=t>=1?Math.round(v*10)/10:x;return y>=t?1:y<=-t?-1:0;}
export function pbMicro(m){ // full Micro score, else the available pillars when they carry at least half the weight (as on the Bias page)
  if(!m)return null;if(Number.isFinite(m.score))return m.score;
  const have=(m.pillars||[]).filter(p=>p&&Number.isFinite(p.score)),w=have.reduce((s,p)=>s+(p.weight??PB_W[p.id]??0),0);
  return w>=50?have.reduce((s,p)=>s+(p.weight??PB_W[p.id]??0)*p.score,0)/w:null;
}
export function pullbackRow(r,m){
  const mac=r&&r.macro;if(!mac||!mac.eligible||!Number.isFinite(mac.score))return null;
  const L=pbWay(mac.score,12);if(!L)return null;
  const ms=pbMicro(m),M=pbWay(ms,5);if(M!==-L)return null;
  return {symbol:r.symbol,dir:L,macro:mac.score,micro:ms};
}
export function pullbackAlerts(rows,microRows,prevPb,watch,off,now){
  const lines=[],p=nyParts(now),pb={};
  for(const [k,t] of Object.entries(prevPb||{}))if(now-t<36*3600000)pb[k]=t;
  if(off||p.h<3||p.h>=20||p.dow==='Sat'||p.dow==='Sun'||(p.dow==='Fri'&&p.h>=17))return {lines,pb};
  const mi=new Map((microRows||[]).map(x=>[x.symbol,x])),fresh=[];
  for(const r of rows||[]){
    if(watch&&watch.length&&!watch.includes(r.symbol))continue;
    const c=pullbackRow(r,mi.get(r.symbol));if(!c)continue;
    const side=c.dir>0?'Bullish':'Bearish',other=c.dir>0?'Bearish':'Bullish',id=c.symbol+'|'+p.date+'|'+side;if(pb[id])continue;
    pb[id]=now;fresh.push('PULLBACK CANDIDATE: '+c.symbol+' - ICE-RULES-1.7 strong '+side+' ('+(c.macro>0?'+':'')+c.macro.toFixed(1)+') while short-term conditions point '+other+' (Micro '+(c.micro>0?'+':'')+c.micro.toFixed(1)+'). A candidate pullback entry, not a warning: time it on your charts. Backtest 2022-26: about 60% right over 20 days; not yet proven live.');
  }
  lines.push(...fresh.slice(0,3));if(fresh.length>3)lines.push('PULLBACK CANDIDATE: '+(fresh.length-3)+' more pairs - see the Bias page (Macro Bias 1.7)');
  return {lines,pb};
}
export function titleFor(lines){
  if(lines.every(l=>/^PULLBACK CANDIDATE:/.test(l)))return lines.length===1?'Macro ICE: pullback candidate':'Macro ICE: pullback candidates';
  if(lines.some(l=>/^LONDON OPEN SUMMARY/.test(l)))return 'Macro ICE: London open summary';
  if(lines.every(l=>/^GOLD (STATUS|DAILY):/.test(l)))return lines.some(l=>/^GOLD STATUS:/.test(l))?'Macro ICE: gold status':'Macro ICE: gold daily';
  if(lines.some(l=>/^WEEK AHEAD/.test(l)))return 'Macro ICE: week ahead';
  if(lines.every(l=>/^STORAGE:/.test(l)))return 'Macro ICE: storage check';
  if(lines.every(l=>/^EARLY CALL ENDED:/.test(l)))return lines.length===1?'Macro ICE: early call ended':'Macro ICE: early calls ended';
  if(lines.every(l=>/^EARLY CALL:/.test(l)))return lines.length===1?'Macro ICE: early call':'Macro ICE: early calls';
  if(lines.every(l=>/^CONFLUENCE GREEN:/.test(l)))return lines.length===1?'Macro ICE: Confluence GREEN':'Macro ICE: Confluence greens';
  if(lines.every(l=>/^WATCH:/.test(l)))return lines.length===1?'Macro ICE: Asian range break':'Macro ICE: Asian range breaks';
  if(lines.every(l=>/^[A-Za-z ]+ is GREEN — /.test(l)))return lines.length===1?'Macro ICE: pair is GREEN':'Macro ICE: '+lines.length+' pairs are GREEN';
  const caution=lines.filter(l=>/WAIT \/ CAUTION|no longer GREEN|HEADS-UP|^OPEN /.test(l)).length;
  if(caution===lines.length)return 'Macro ICE: WAIT / CAUTION';
  if(lines.every(l=>/SIGNAL CONFIRMED/.test(l)))return lines.length===1?'Macro ICE: '+lines[0].split(' SIGNAL')[0]+' signal confirmed':'Macro ICE: '+lines.length+' signals confirmed';
  return 'Macro ICE: '+lines.length+' update'+(lines.length===1?'':'s')+(caution?' (incl. WAIT / CAUTION)':'');
}
export function marketClosed(now){
  const d=new Date(now),day=d.getUTCDay(),h=d.getUTCHours();
  return day===6||(day===5&&h>=22)||(day===0&&h<22);
}
export function message(fresh,calendar,evidence,now){
  return fresh.map(a=>{
    const k=eventRisk(a.ccys,now,24,calendar,evidence).events[0];
    const risk=k?' ⚠ '+(k.kind==='central bank'?'central bank':'release')+' '+k.ccy+' '+(k.approx?eventIn(k,now):'in '+eventIn(k,now)):'';
    return a.key+' is GREEN — '+String(a.dir||'').toUpperCase()+risk;
  });
}

const readJson=async f=>{try{return JSON.parse(await readFile(path.join(DIR,f),'utf8'));}catch{return null;}};
const readLines=async f=>{try{return (await readFile(path.join(DIR,f),'utf8')).split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));}catch{return [];}};
async function get(p){
  try{const r=await fetch(BASE+p+(p.includes('?')?'&':'?')+'m='+Date.now(),{signal:AbortSignal.timeout(30000),redirect:'error'});if(!r.ok)return null;return await r.json();}catch{return null;}
}
function balloon(title,text){
  const script="Add-Type -AssemblyName System.Windows.Forms;$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[System.Drawing.SystemIcons]::Information;$n.Visible=$true;$n.ShowBalloonTip(20000,$env:MACRO_ICE_TITLE,$env:MACRO_ICE_ALERT,'Info');Start-Sleep -Seconds 21;$n.Dispose()";
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,MACRO_ICE_TITLE:title,MACRO_ICE_ALERT:text.slice(0,250)}});
  child.on('error',()=>{});child.unref();
}
function popup(title,text){
  // a small always-visible message box (balloons are hidden by Windows Do Not Disturb / Focus Assist). It is started the same way as the working test (not detached, not hidden)
  // and waited for, so Windows shows it; it closes itself after 50 seconds.
  return new Promise(resolve=>{
    const child=spawn('wscript.exe',['//Nologo',path.join(DIR,'show-popup.vbs'),title,text.replace(/\r?\n/g,' | ').slice(0,400)],{stdio:'ignore'});
    const t=setTimeout(resolve,70000);
    child.on('error',()=>{clearTimeout(t);resolve();});child.on('close',()=>{clearTimeout(t);resolve();});
  });
}
export function popupText(lines){return lines.length>3?lines.slice(0,3).join('\n')+'\n+'+(lines.length-3)+' more (full list on your phone and in the log)':lines.join('\n');}
// Batch 72: the first 40 characters of a notice line identify it; the clock-dependent tail may differ between the PC and the cloud copy
export function cloudFilter(lines,recentTexts){
  const seen=new Set();for(const t of recentTexts||[])for(const l of String(t).split('\n'))if(l.trim())seen.add(l.trim().slice(0,40));
  return lines.filter(l=>!seen.has(String(l).trim().slice(0,40)));
}
async function recentPhone(topic){
  try{const r=await fetch((process.env.ALERTS_NTFY_BASE||'https://ntfy.sh/')+encodeURIComponent(topic)+'/json?poll=1&since=2h',{signal:AbortSignal.timeout(15000)});if(!r.ok)return null;
   return (await r.text()).split('\n').filter(Boolean).map(x=>{try{const o=JSON.parse(x);return o.event==='message'?String(o.message||''):'';}catch(e){return '';}});}
  catch(e){return null;}
}
export async function phone(title,text){
  const topic=(await readLines('ntfy-topic.txt'))[0];if(!topic)return;
  if(process.env.ALERTS_CLOUD){const recent=await recentPhone(topic);if(recent){const keep=cloudFilter(text.split('\n'),recent);if(!keep.length)return;text=keep.join('\n');}}
  try{const r=await fetch((process.env.ALERTS_NTFY_BASE||'https://ntfy.sh/')+encodeURIComponent(topic),{method:'POST',body:text,headers:{Title:title,Priority:'high',Tags:'chart_with_upwards_trend'},signal:AbortSignal.timeout(15000)});return 'ntfy.sh answered '+r.status+' (topic '+String(topic).slice(0,3)+'***, not written to the log)';}
  catch(e){return 'ntfy.sh could not be reached from this PC: '+(e.cause&&e.cause.code||e.message);}
}
async function notify(lines,log){
  const title=titleFor(lines);
  const text=lines.join('\n');
  if(!process.env.ALERTS_NO_NOTIFY){const cloud=!!process.env.ALERTS_CLOUD;if(!cloud)balloon(title,text);const shown=cloud||existsSync(path.join(DIR,'alerts-no-popup.txt'))?Promise.resolve():popup(title,popupText(lines));const pr=await phone(title,text);if(pr&&log)await log('phone: '+pr);await shown;}
}

async function main(){
  const now=Number(process.env.ALERTS_NOW)||Date.now(),args=process.argv.slice(2);
  if(args.includes('--test')){
    const msg='TEST - GBPNZD is GREEN — BUY (example only)';
    const shown=popup('Macro ICE: pair is GREEN',msg);console.log('Message box shown (same code as a real alert). Click OK or wait.');
    const topic=(await readLines('ntfy-topic.txt'))[0];
    console.log(topic?await phone('Macro ICE: pair is GREEN',msg):'No ntfy-topic.txt, so no phone notice.');
    await shown;return;}
  // Batch 73: once a day (PC only) check free disk space, growing folders and the dashboard's saved data; a STORAGE notice means ask Claude for a cleanup
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')&&!existsSync(path.join(DIR,'alerts-no-storage.txt'))){
    try{const {storageCheck}=await import('./storage.mjs');const sr=await storageCheck(DIR,BASE,now);if(sr.lines.length){await mkdir(path.join(DIR,'logs'),{recursive:true});const slog=async t=>{await appendFile(path.join(DIR,'logs','alerts-'+new Date(now).toISOString().slice(0,10)+'.log'),new Date(now).toISOString()+' '+t+'\n');};await slog('ALERT: '+sr.lines.join(' | '));await notify(sr.lines,slog);}}catch(e){/* a storage check problem never stops the alerts */}
  }
  // Batch 81: send the MT5 manufacturing PMI calendar file to the dashboard (PC only; never stops the alerts)
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {calendarSync}=await import('./calendar-sync.mjs');await calendarSync(DIR,BASE);}catch(e){/* ignore */}}
  // 30 Dec 2026: import Forex Factory history files saved by the bookmarklet (Downloads) before the surprise rebuild uses them
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {importFfDownloads}=await import('./shadow-feeds/ff-history-import.mjs');await importFfDownloads(DIR);}catch(e){/* ignore */}}
  // Batch 212: rebuild the 1.6 surprise-led bias from the MT5 consensus export and send it (at most every 15 minutes unless it changed)
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {surprise16Sync}=await import('./shadow-feeds/surprise16-sync.mjs');await surprise16Sync(DIR,BASE);}catch(e){/* ignore */}}
  // 30 Dec 2026: daily cross-source reconciliation (after 06:00 UTC) and the phone digest (after 06:45 UTC). PC only; context only.
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const now=new Date(),day=now.toISOString().slice(0,10);let last='';try{last=JSON.parse(await readFile(path.join(DIR,'reconcile-status.json'),'utf8')).checkedAt.slice(0,10);}catch{}
   if(last!==day&&now.getUTCHours()>=6){const {reconcile}=await import('./reconcile.mjs');await reconcile();}}catch(e){/* ignore */}}
  // 30 Dec 2026: hourly official-source check of 1.7 release actuals (detached, read-only), then the coverage report.
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const f=path.join(DIR,'shadow-feeds','data','official-actuals.json');let age=1e12;try{age=Date.now()-(await (await import('node:fs/promises')).stat(f)).mtimeMs;}catch{}
   if(age>55*60000){const {spawn}=await import('node:child_process');spawn(process.execPath,[path.join(DIR,'shadow-feeds','official-actuals.mjs')],{cwd:path.join(DIR,'shadow-feeds'),detached:true,stdio:'ignore',windowsHide:true}).unref();
    await (await import('node:fs/promises')).utimes(f,new Date(),new Date()).catch(()=>{});}}catch(e){/* ignore */}}
  // 30 Dec 2026: daily independent audits (detached, read-only; about 5 minutes).
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const now=new Date(),day=now.toISOString().slice(0,10);let last='';try{last=JSON.parse(await readFile(path.join(DIR,'audits-status.json'),'utf8')).startedAt.slice(0,10);}catch{}
   if(last!==day&&now.getUTCHours()>=7){const {spawn}=await import('node:child_process');spawn(process.execPath,[path.join(DIR,'daily-audits.mjs')],{cwd:DIR,detached:true,stdio:'ignore',windowsHide:true}).unref();
    await (await import('node:fs/promises')).writeFile(path.join(DIR,'audits-status.json'),JSON.stringify({startedAt:now.toISOString(),checkedAt:null,running:true}));}}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {dueDigest}=await import('./daily-digest.mjs');const d=await dueDigest();if(d)await phone(d.title,d.text);}catch(e){/* ignore */}}
  // OIS 6M path forward validation (research only; logs daily calls and scores them after 20 ECB fixings)
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {oisForward}=await import('./shadow-feeds/ois-forward.mjs');await oisForward(path.join(DIR,'shadow-feeds'));}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {metiSync}=await import('./meti-sync.mjs');await metiSync(DIR,BASE);}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {estatSync}=await import('./estat-sync.mjs');await estatSync(DIR,BASE);}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {bfsSync}=await import('./bfs-sync.mjs');await bfsSync(DIR,BASE);}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {liquiditySync}=await import('./liquidity-sync.mjs');await liquiditySync(DIR,BASE);}catch(e){/* ignore */}}
  if(!process.env.ALERTS_CLOUD&&!process.env.ALERTS_NO_NOTIFY&&!args.includes('--list')){try{const {autoFetch}=await import('./auto-fetch.mjs');await autoFetch(DIR,BASE);}catch(e){/* ignore */}}
  // Batch 220: alerts follow ICE-RULES-1.6 (the live bias). alerts-rules.txt: "s16" (default) or "14" to go back to ICE-RULES-1.4.
  // Batch 229: two live modes. alerts-rules.txt: "s17" (ICE-RULES-1.7, default), "s16" (ICE-RULES-1.6) or "14" (1.4 backdrop).
  let R16=await (async()=>{try{const v=(await readFile(path.join(DIR,'alerts-rules.txt'),'utf8')).trim();return v==='14'?'':(/^[a-z0-9]{2,6}$/.test(v)?v:'s17');}catch{return 's17';}})();
  let [di,latest]=await Promise.all([get('/api/ice/direction-intelligence?frame=1H&rules='+(R16||'14')),get('/api/ice/latest'+(R16?'?rules='+R16:''))]);
  // if the dashboard does not serve the requested mode yet (e.g. before Batch 229 is published), fall back to ICE-RULES-1.6
  if(R16==='s17'&&!(latest&&latest.analysis&&latest.analysis.preview&&latest.analysis.preview.rules==='s17')){R16='s16';[di,latest]=await Promise.all([get('/api/ice/direction-intelligence?frame=1H&rules=s16'),get('/api/ice/latest?rules=s16')]);}
  const log=async t=>{await mkdir(path.join(DIR,'logs'),{recursive:true});await appendFile(path.join(DIR,'logs','alerts-'+new Date(now).toISOString().slice(0,10)+'.log'),new Date(now).toISOString()+' '+t+'\n');};
  if(!di||!Array.isArray(di.rows)||!latest||!latest.analysis){await log('SKIPPED: the dashboard did not answer properly');return;}
  // Readiness log (13 Dec 2026): once per UTC day after 20:00 UTC, save the raw inputs the Batch 267 readiness gates use, so a later
  // test can recompute READY/WAIT/BLOCKED/NO_BIAS with the page's own iceReadiness and score them against outcomes. Never blocks alerts.
  try{const d=new Date(now),day=d.toISOString().slice(0,10),mark=path.join(DIR,'readiness-log-day.txt');
   let last='';try{last=(await readFile(mark,'utf8')).trim();}catch{}
   if(d.getUTCHours()>=20&&last!==day&&d.getUTCDay()>=1&&d.getUTCDay()<=5){
    const rowsOut=di.rows.map(r=>({symbol:r.symbol,macro:r.macro?{eligible:r.macro.eligible,bias:r.macro.bias,score:r.macro.score,gateReason:r.macro.gateReason||null}:null,
     tactical:r.tactical?{ok:r.tactical.ok,value:r.tactical.value}:null,weekly:r.weekly?{ok:r.weekly.ok,direction:r.weekly.direction}:null,
     alignment:r.alignment?{selected:r.alignment.selected,weekly:r.alignment.weekly}:null,execution:{h4:r.execution&&r.execution.h4?{ok:r.execution.h4.ok,direction:r.execution.h4.direction}:null}}));
    await mkdir(path.join(DIR,'logs'),{recursive:true});
    await appendFile(path.join(DIR,'logs','readiness-inputs.jsonl'),JSON.stringify({day,at:d.toISOString(),rules:R16||'14',rows:rowsOut})+String.fromCharCode(10));
    await writeFile(mark,day);await log('READINESS LOG: '+rowsOut.length+' pairs saved for '+day);
   }}catch(e){await log('READINESS LOG FAILED: '+(e&&e.message||e));}
  const greens=currentGreens(di.rows,latest.analysis.assets,latest.calendar,latest.indicatorEvidence||[],now);
  if(args.includes('--list')){
    const ev=latest.indicatorEvidence||[];
    console.log('Green right now:');
    for(const [k,g] of Object.entries(greens))console.log(' ',message([{key:k,...g}],latest.calendar,ev,now)[0]);
    if(!Object.keys(greens).length)console.log('  nothing');return;
  }
  if(marketClosed(now)){
    // Batch 67: the Sunday week-ahead notice goes out before the market opens, once per Sunday
    const prevW=await readJson('alerts-state.json');
    const wo=prevW?weeklyOutlook(di.rows,latest.calendar,latest.indicatorEvidence||[],now,prevW.weeklyDay):null;
    if(wo){const tmpW=path.join(DIR,'alerts-state.tmp');await writeFile(tmpW,JSON.stringify({...prevW,weeklyDay:wo.day},null,1));await rename(tmpW,path.join(DIR,'alerts-state.json'));await log('ALERT: '+wo.lines.join(' | '));await notify(wo.lines,log);return;}
    await log('market closed - nothing checked');return;}
  const prev=await readJson('alerts-state.json');
  const watch=await readLines('alerts-watch.txt');
  const first=!prev;
  // first run under the follow-the-call rule: current greens are recorded without a notice (no burst of calls that already existed)
  const lightSeed=!first&&!(prev&&prev.lightRule==='call1');
  const {fresh,notified}=newAlerts(greens,lightSeed?{...(prev||{}),lights:Object.fromEntries(Object.entries(greens).map(([k,g])=>[k,{dir:g.dir}]))}:(prev||{}),now,watch);
  if(lightSeed)await log('GREEN BASELINE (follow-the-call rule): '+(Object.keys(greens).join(', ')||'none')+' recorded without a notice');
  const ev=latest.indicatorEvidence||[],prevL=(prev&&prev.lights)||{};
  const lines=first?[]:message(fresh,latest.calendar,ev,now);
  const cx5=first||lightSeed?{announce:{},wait:{},keep:{}}:confirmExits(prevL,greens,prev&&prev.pendingExit,now);
  // 1 Jan 2027: an exit caused only by a stale saved assessment (PC asleep, collection late) is held, not announced: the pair stays
  // remembered and is compared again once the data is current (the 1 Jan sleep made EURAUD/AUDNZD 'not green' for 11 hours).
  const held=holdStaleExits(cx5,di.rows);if(held.length)await log('EXIT HELD (saved assessment stale, not a rule change): '+held.join(', '));
  const exits=first||lightSeed?[]:exitAlerts(cx5.announce,greens,now,latest.calendar,ev,watch,di.rows);
  if(Object.keys(cx5.wait).length)await log('EXIT WAITING FOR CONFIRMATION: '+Object.keys(cx5.wait).join(', '));
  const allCcy=[...new Set([...Object.keys(greens),...Object.keys(prevL)].flatMap(ccysOf))];
  const hu=first?{lines:[],keys:{}}:headsUp(allCcy,now,latest.calendar,ev,(prev&&prev.heads)||{});
  const heads={};for(const [k,v] of Object.entries({...((prev&&prev.heads)||{}),...hu.keys}))if(now-v<48*3600000)heads[k]=v;
  const np=nyParts(now),londonNow=np.h>=3&&np.h<7,cgWin=!first&&np.h>=3&&np.h<20&&np.dow!=='Sat'&&np.dow!=='Sun'&&!existsSync(path.join(DIR,'alerts-no-confgreen.txt')),calWin=!first&&np.h>=3&&np.h<20&&np.dow!=='Sat'&&np.dow!=='Sun'&&!existsSync(path.join(DIR,'alerts-no-calibration.txt'));
  const ecWin=!first&&!existsSync(path.join(DIR,'alerts-no-early.txt'));
  const ech=ecWin&&di.rows.some(r=>r&&r.macro&&r.macro.eligible&&Math.abs(r.macro.score)>=7)?await get('/api/ice/history16?mode=17&withReconstructed=1&days=16'):null;
  const ecx=first?{lines:[],active:(prev&&prev.ecActive)||{}}:earlyCallExits(di.rows,prev&&prev.ecActive,watch,now);
  const eca=ech?earlyCallAlerts(di.rows,ech,prev&&prev.ec,watch,false,now,ecx.active):{lines:[],ec:(prev&&prev.ec)||{}};
  const pbWin=!first&&np.h>=3&&np.h<20&&np.dow!=='Sat'&&np.dow!=='Sun'&&!(np.dow==='Fri'&&np.h>=17)&&!existsSync(path.join(DIR,'alerts-no-pullback.txt'));
  const pbRows=pbWin&&di.rows.some(r=>r&&r.macro&&r.macro.eligible&&Math.abs(r.macro.score)>=12)?await get('/api/micro-bias?symbol=EURUSD&broker=HFM'):null;
  const pbk=pbRows&&Array.isArray(pbRows.rows)?pullbackAlerts(di.rows,pbRows.rows,prev&&prev.pb,watch,false,now):{lines:[],pb:(prev&&prev.pb)||{}};
  const cgSeed=first||!(prev&&prev.cgRule==='b390');
  const research=(Object.keys(greens).length||londonNow||cgWin||calWin||cgSeed)?await get('/api/ice/research'):null;
  const pt=patternAlerts(first?{}:greens,research,prev&&prev.pats,now);
  // first run: remember current pattern reads silently so they are not announced as news
  const pats=first?Object.fromEntries(Object.keys(greens).flatMap(k=>patternReads(k,research).map(r=>[r.id,now]))):pt.pats;
  const pos=first?null:await latestPositions(now);
  const pa=pos?positionAlerts(pos,di.rows,prev&&prev.against):{lines:[],against:(prev&&prev.against)||{}};
  // Batch 64: Asian-range break watch (London only) and the London-open summary; the first run records them silently
  const ab=asianBreakAlerts(research,now,prev&&prev.breaks,watch);
  const sm=first?null:londonSummary(di.rows,research,latest.calendar,ev,now,prev&&prev.summaryDay);
  let cg={lines:[],last:(prev&&prev.cgLast)||{},notified:(prev&&prev.cgNotified)||{}};
  // positioning (COT) is weekly data in a large download, so it is fetched at most once every 6 hours and kept in alerts-state.json
  let cotCache=(prev&&prev.cotCache)||null;
  let calAt=(prev&&prev.calAt)||0;
  if((cgWin||calWin||cgSeed)&&research){
    if(!cotCache||!cotCache.map||!(now-cotCache.at<6*3600000)){const [wsEv,fred]=await Promise.all([get('/api/workspace/evidence?days=1'),get('/api/fred/saved')]);if(wsEv||fred)cotCache={at:now,map:cotMapFrom(wsEv,fred)};}
    if(cotCache&&cotCache.map){
      const cx={research,cot:cotCache.map,calendar:latest.calendar,evidence:latest.indicatorEvidence||[],now};
      // Batch 71: one Confluence reading per pair per hour goes into confluence-log.jsonl and calibration.html is refreshed (no phone notice)
      if(calWin&&!(now-calAt<55*60000)){try{await appendSnapshots(DIR,calSnapshot(di.rows,cx,now,confluenceRow));await writeReport(DIR,now);calAt=now;}catch(e){await log('calibration log failed: '+e.message);}}
      if(cgSeed){const last={};for(const r of di.rows){let c;try{c=confluenceRow(r,cx);}catch(e){continue;}if(c.call==='TRADE')last[c.symbol]={dir:c.dir,at:now};}cg={lines:[],last,notified:(prev&&prev.cgNotified)||{}};await log('CONFLUENCE BASELINE (Batch 390 rule): '+(Object.keys(last).join(', ')||'none')+' recorded without a notice');}
      else if(cgWin)cg=confluenceGreenAlerts(di.rows,cx,prev&&prev.cgLast,prev&&prev.cgNotified,watch,false);}}
  const summaryDay=first?(np.h>=3&&np.h<5?np.date:null):(sm?sm.day:(prev&&prev.summaryDay)||null);
  if(!first&&sm)lines.unshift(...sm.lines);
  const gs=goldStatus(latest.analysis.assets,prev&&prev.gStatus,greens,first,watch,now);if(gs.line)lines.push(gs.line);
  const gd=goldDaily(latest.analysis.assets,prev&&prev.gDay,np,first,watch,!!gs.line);if(gd.line)lines.push(gd.line);
  const sentNow=new Set(fresh.map(f=>f.key));
  lines.push(...eca.lines,...ecx.lines,...cg.lines.filter(l=>!sentNow.has((l.match(/^CONFLUENCE GREEN: ([A-Z]{6}) /)||[])[1])),...pbk.lines,...pt.lines,...(first?[]:ab.lines),...exits,...hu.lines,...pa.lines);
  const lights={...cx5.keep};for(const [k,g] of Object.entries(greens))lights[k]={dir:g.dir};
  const tmp=path.join(DIR,'alerts-state.tmp');await writeFile(tmp,JSON.stringify({lights,notified:first?{}:notified,heads,pats,against:pa&&pa.against||{},breaks:ab.breaks,summaryDay,weeklyDay:(prev&&prev.weeklyDay)||null,cotCache,cgLast:cg.last,cgNotified:cg.notified,ec:eca.ec,ecActive:ecx.active,pendingExit:cx5.wait,lightRule:'call1',cgRule:(cgSeed&&!(cotCache&&cotCache.map&&research))?((prev&&prev.cgRule)||null):'b390',pb:pbk.pb,calAt,gStatus:gs.status||null,gDay:gd.day||null,at:new Date(now).toISOString()},null,1));await rename(tmp,path.join(DIR,'alerts-state.json'));
  await log(first?'baseline saved: '+Object.keys(greens).join(', '):(lines.length?'ALERT: '+lines.join(' | '):'no new green calls')+' ['+Object.keys(greens).length+' green]');
  if(lines.length)await notify(lines,log);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
