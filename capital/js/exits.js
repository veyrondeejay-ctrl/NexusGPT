export function recoveryFor(rows,trade){
 const history=rows.filter(t=>t.accountId===trade.accountId&&t.env===trade.env);
 const last=history.filter(t=>t.status==='closed'&&t.closedAt<=trade.openedAt).sort((a,b)=>b.closedAt-a.closedAt)[0];
 if(!last?.id||!Number.isFinite(last.pl)||last.pl>=0||last.source==='manual')return {};
 if(history.some(t=>t.recoveryOf===last.id||t.openedAt>=last.closedAt&&t.id!==last.id))return {};
 return {recoveryOf:last.id,recoveryTarget:Math.ceil(-last.pl*105-1e-8)/100};
}
export function earlyExit(plan,upl,s,now=Date.now()){
 if(plan.source==='manual'||plan.parentId||plan.exitReason||!Number.isFinite(upl))return null;
 if(s.recoverExit&&plan.recoveryTarget>0&&upl>=plan.recoveryTarget)return 'RECOVERY_TARGET';
 if(s.firstExit&&plan.riskAmount>0&&upl>=plan.riskAmount)return 'FIRST_TARGET';
 if(plan.mode==='SCALP'&&s.quickScalp&&plan.riskAmount>0){
  if(upl>=plan.riskAmount*0.25)return 'QUICK_PROFIT';
  if(now-plan.openedAt>=60000)return 'QUICK_TIME_LIMIT';
 }
 return null;
}
