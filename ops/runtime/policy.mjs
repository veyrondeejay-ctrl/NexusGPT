export function validateStart(platform,environment,account,confirmation,settings){
 if(!['demo',platform==='binary'?'real':'live'].includes(environment))return 'Invalid environment';
 if(!account||!/^[-\w]{1,64}$/.test(account))return 'Select an account';
 if(confirmation!==environment+' '+account)return 'Confirm the selected account';
 const positive=n=>Number.isFinite(n)&&n>0;
 if(platform==='binary'){
  if(![settings?.stake,settings?.stopLoss,settings?.takeProfit].every(positive))return 'Set stake, stop and target first';
 }else{
  if(!positive(settings?.dailyLossPct)||settings.dailyLossPct>100||!Number.isInteger(settings.maxOpen)||settings.maxOpen<1||settings.maxOpen>20||!['SCALP','SWING','DAY'].every(k=>positive(settings.riskPct?.[k])&&settings.riskPct[k]<=settings.dailyLossPct))return 'Review daily loss, trade risk and position limits first';
 }
 return '';
}
