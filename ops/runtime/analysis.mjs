// A small, bounded ranking adjustment. It cannot promote a rejected setup or increase size.
export function evidence(values){
 const sample=values.filter(Number.isFinite).slice(-100);
 const n=sample.length;
 const mean=n?sample.reduce((s,x)=>s+x,0)/n:0;
 const recent=sample.slice(-12).reduce((s,x)=>s+x,0)/12;
 const adjustment=n<30||Math.sign(mean)!==Math.sign(recent)?0:Math.max(-1,Math.min(1,mean*n/(n+30)));
 return {n,mean,adjustment};
}
const binKey=c=>[c.symbol,c.type,c.barrier??'',c.duration,c.label].join('|');
const capKey=c=>[c.epic,c.mode,c.dir,c.regime].join('|');
export function analyse({engine,scanner},store){
 const saved=JSON.parse(store.getItem('analysis.v1')||'{}');
 const pending=new Map(saved.pending||[]),history=new Map(saved.history||[]);
 const groups=new Map();
 let last=0,leader=null;
 function index(){
  if(Date.now()-last<10000)return;
  groups.clear(); last=Date.now();
  for(const s of scanner.shadow){
   if(!s.live||typeof s.won!=='boolean'||!(s.ratio>1)||!Number.isFinite(s.t))continue;
   const key=binKey(s),rows=groups.get(key)||[];
   if(rows.length&&s.t-rows.at(-1).t<Math.max(5000,Number(s.duration||1)*2000))continue;
   rows.push({t:s.t,r:s.won?s.ratio-1:-1});groups.set(key,rows);
  }
 }
 if(scanner){
  const rank=scanner.ranked.bind(scanner);
  scanner.ranked=(filter)=>{
   const rows=rank(filter);
   if(!rows.length||rows[0].state!=='READY')return rows;
   index();
   const head=rows.filter(c=>c.state==='READY');
   const rated=head.map(c=>{
    const stats=evidence((groups.get(binKey({...c.spec,symbol:c.symbol}))||[]).map(x=>x.r));
    return {c,stats,score:c.evCons+0.02*stats.adjustment};
   }).sort((a,b)=>b.score-a.score);
   const best=rated[0];
   leader={name:best.c.symbol+' · '+best.c.spec.label,...best.stats,at:Date.now()};
   return rated.map(x=>x.c).concat(rows.slice(head.length));
  };
 }else{
  const arbitrate=engine.arbitrate.bind(engine),queue=new Map();
  let scheduled=false;
  engine.arbitrate=shot=>{
   const m=engine.markets.get(shot.epic);
   if(!m||m.status!=='TRADEABLE'||Date.now()-m.at>15000||!(shot.risk>0))return;
   const key=capKey(shot);
   if(!pending.has(key)&&Number.isFinite(shot.tp2)&&Number.isFinite(shot.stop)){
    const entry=shot.dir>0?m.ask:m.bid;
    if(Number.isFinite(entry))pending.set(key,{entry,dir:shot.dir,epic:shot.epic,stop:shot.stop,tp:shot.tp2,risk:shot.risk,at:Date.now()});
   }
   queue.set(shot.id,shot);
   if(scheduled)return;
   scheduled=true;
   queueMicrotask(()=>{
    scheduled=false;
    const list=[...queue.values()].map(c=>{
     const stats=evidence(history.get(capKey(c))||[]);
     return {c,stats,score:c.score+3*stats.adjustment};
    }).sort((a,b)=>b.score-a.score);
    queue.clear();
    for(const {c,stats} of list){
     if(engine.shots.get(c.id)!==c)continue;
     if(engine.validate(c).ok&&(!leader||leader.at!==last))leader={name:c.epic+' · '+c.mode,...stats,at:last};
     arbitrate(c);
    }
   });
  };
  engine.on('quotes',()=>{
   last=Date.now();
   for(const [key,p] of pending){
    const m=engine.markets.get(p.epic);
    if(last-p.at>86400000){pending.delete(key);continue;}
    if(!m||m.status!=='TRADEABLE'||m.at<=p.at||last-m.at>15000)continue;
    const exit=p.dir>0?m.bid:m.ask;
    if(!Number.isFinite(exit))continue;
    if((exit-p.stop)*p.dir>0&&(exit-p.tp)*p.dir<0)continue;
    const values=history.get(key)||[];
    values.push((exit-p.entry)*p.dir/p.risk);
    history.set(key,values.slice(-100));pending.delete(key);
   }
  });
  setInterval(()=>store.setItem('analysis.v1',JSON.stringify({pending:[...pending],history:[...history].slice(-500)})),30000);
 }
 return ()=>({observed:scanner?scanner.shadow.length:[...history.values()].reduce((n,a)=>n+a.length,0),leader:leader&&Date.now()-leader.at<30000?leader:null});
}
