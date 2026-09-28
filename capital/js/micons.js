// Market icons for Nexus CFDs (assets/markets/<key>.webp — 180 hand-made icons: forex majors, crosses and exotics,
// commodities, indices, crypto, bonds and stocks). iconKey() finds the icon for a Capital.com market from its epic
// (EURUSD, OIL_BRENT, US500, BTCUSD, AAPL…) and, failing that, from its name ("Brent Crude", "Germany 40"…).
// Markets without an icon keep the lettered badge.
const KEYS = new Set(('aapl aave ada aluminium amd amzn arb atom au200 audcad audchf audjpy audnzd audsgd audusd avax baba bch bnb bonk bp brent btc '
  + 'cadchf cadjpy cadsgd ch20 chfjpy chinatech cleanenergy cn50 cocoa coffee copper corn cotton cro crude de40 doge dot dxy es35 etc eth eu50 eubanks '
  + 'eubund euraud eurcad eurchf eurcnh eurczk eurdkk eurgbp eurhuf eurjpy eurmxn eurnok eurnzd eurpln eursek eursgd eurtry eurusd eurzar fet fil floki '
  + 'fr40 gasoil gasoline gbpaud gbpcad gbpchf gbphkd gbpjpy gbpnzd gbpsgd gbpusd gmx gold googl grt hbar heatingoil hk50 hsbc icp imx in50 inj it40 '
  + 'japanbond jp225 kas kr200 lead leanhogs link livecattle ltc lumber meta msciem msciworld msft mxnjpy nasdaqbiotech natgas near nflx nickel nl25 '
  + 'noksek nvda nzdcad nzdchf nzdjpy nzdusd oat op orangejuice palladium pepe platinum plnjpy pol render rice russell2000 sa40 sei sg20 sgdjpy shell '
  + 'shib silver sol soybeans soyoil sugar sui tin ton trx tryjpy tsla tsmc tw50 uk100 ukgilt uni us100 us10y us2000 us2y us30 us30y us500 usdcad '
  + 'usdchf usdcnh usdczk usddkk usdhkd usdhuf usdjpy usdmxn usdnok usdpln usdsgd usdtry usdzar vix wheat xlm xrp zarjpy zinc').split(' '));

// Epic spellings Capital.com (and other brokers) use → icon.
const ALIAS = {
  XAUUSD: 'gold', GOLD: 'gold', XAGUSD: 'silver', SILVER: 'silver', XPTUSD: 'platinum', XPDUSD: 'palladium', ALUMINUM: 'aluminium', ALUMINIUM: 'aluminium',
  OILBRENT: 'brent', BRENT: 'brent', UKOIL: 'brent', BRENTOIL: 'brent', OILCRUDE: 'crude', CRUDE: 'crude', USOIL: 'crude', WTI: 'crude', OIL: 'crude', CRUDEOIL: 'crude',
  NATURALGAS: 'natgas', NATGAS: 'natgas', NGAS: 'natgas', NG: 'natgas', HEATINGOIL: 'heatingoil', HO: 'heatingoil', GASOLINE: 'gasoline', RB: 'gasoline', RBOB: 'gasoline', GASOIL: 'gasoil', GSOIL: 'gasoil',
  COCOA: 'cocoa', USCOCOA: 'cocoa', CC: 'cocoa', COFFEE: 'coffee', COFFEEARABICA: 'coffee', KC: 'coffee', SUGAR: 'sugar', SB: 'sugar', COTTON: 'cotton', CT: 'cotton', CORN: 'corn', ZC: 'corn', WHEAT: 'wheat', ZW: 'wheat',
  SOYBEAN: 'soybeans', SOYBEANS: 'soybeans', ZS: 'soybeans', SOYBEANOIL: 'soyoil', SOYOIL: 'soyoil', ZL: 'soyoil', ORANGEJUICE: 'orangejuice', OJ: 'orangejuice', LEANHOGS: 'leanhogs', HE: 'leanhogs',
  LIVECATTLE: 'livecattle', LE: 'livecattle', LUMBER: 'lumber', LB: 'lumber', NICKEL: 'nickel', ZINC: 'zinc', TIN: 'tin', LEAD: 'lead', OAT: 'oat', OATS: 'oat', ZO: 'oat', RICE: 'rice', ROUGHRICE: 'rice', ZR: 'rice', COPPER: 'copper', HG: 'copper',
  US500: 'us500', SPX500: 'us500', SP500: 'us500', US100: 'us100', USTEC: 'us100', NAS100: 'us100', US30: 'us30', WALLST30: 'us30', DJ30: 'us30', US2000: 'us2000', RTY: 'russell2000', RUSSELL2000: 'russell2000', US2000CASH: 'us2000',
  DE40: 'de40', GER40: 'de40', DAX40: 'de40', DE30: 'de40', UK100: 'uk100', FTSE100: 'uk100', FR40: 'fr40', FRA40: 'fr40', F40: 'fr40', EU50: 'eu50', EUSTX50: 'eu50', STOXX50: 'eu50', ES35: 'es35', ESP35: 'es35', SP35: 'es35',
  IT40: 'it40', ITA40: 'it40', NL25: 'nl25', NETH25: 'nl25', N25: 'nl25', CH20: 'ch20', SWI20: 'ch20', SMI20: 'ch20', J225: 'jp225', JP225: 'jp225', JPN225: 'jp225', N225: 'jp225', HK50: 'hk50', HSI50: 'hk50',
  CN50: 'cn50', CHN50: 'cn50', CHINA50: 'cn50', CHINAA50: 'cn50', AU200: 'au200', AUS200: 'au200', SG20: 'sg20', SGP20: 'sg20', SING20: 'sg20', IN50: 'in50', INDIA50: 'in50', NIFTY50: 'in50', SA40: 'sa40', SAF40: 'sa40',
  VIX: 'vix', VOLX: 'vix', DXY: 'dxy', USDX: 'dxy', DOLLARINDEX: 'dxy', TW50: 'tw50', TAIWAN50: 'tw50', KR200: 'kr200', KOSPI200: 'kr200', KOREA200: 'kr200', MSCIEM: 'msciem', MSCIWORLD: 'msciworld',
  US10Y: 'us10y', US10YR: 'us10y', TNOTE: 'us10y', US2Y: 'us2y', US2YR: 'us2y', US30Y: 'us30y', US30YR: 'us30y', TBOND: 'us30y', UKGILT: 'ukgilt', GILT: 'ukgilt', BUND: 'eubund', EUBUND: 'eubund', JGB: 'japanbond', JAPANBOND: 'japanbond',
  AAPL: 'aapl', TSLA: 'tsla', NVDA: 'nvda', MSFT: 'msft', AMZN: 'amzn', META: 'meta', FB: 'meta', GOOGL: 'googl', GOOG: 'googl', NFLX: 'nflx', AMD: 'amd', BABA: 'baba', SHEL: 'shell', SHELL: 'shell', RDSA: 'shell', BP: 'bp', BPL: 'bp', HSBC: 'hsbc', HSBA: 'hsbc', TSM: 'tsmc', TSMC: 'tsmc',
  MATIC: 'pol', POL: 'pol', RNDR: 'render', RENDER: 'render',
};
// Names (as Capital.com shows them) → icon, for epics not listed above.
const BY_NAME = [
  [/\bgold\b/i, 'gold'], [/\bsilver\b/i, 'silver'], [/platinum/i, 'platinum'], [/palladium/i, 'palladium'], [/alumin/i, 'aluminium'], [/copper/i, 'copper'],
  [/brent/i, 'brent'], [/crude|wti/i, 'crude'], [/natural gas/i, 'natgas'], [/heating oil/i, 'heatingoil'], [/gasoline|rbob/i, 'gasoline'], [/gas ?oil/i, 'gasoil'],
  [/cocoa/i, 'cocoa'], [/coffee/i, 'coffee'], [/sugar/i, 'sugar'], [/cotton/i, 'cotton'], [/\bcorn\b/i, 'corn'], [/wheat/i, 'wheat'], [/soybean oil/i, 'soyoil'], [/soybean/i, 'soybeans'],
  [/orange juice/i, 'orangejuice'], [/lean hogs/i, 'leanhogs'], [/live cattle/i, 'livecattle'], [/lumber/i, 'lumber'], [/nickel/i, 'nickel'], [/\bzinc\b/i, 'zinc'], [/\btin\b/i, 'tin'], [/\blead\b/i, 'lead'], [/\boats?\b/i, 'oat'], [/\brice\b/i, 'rice'],
  [/russell/i, 'russell2000'], [/nasdaq biotech/i, 'nasdaqbiotech'], [/nasdaq|us tech/i, 'us100'], [/s&p ?500|us 500/i, 'us500'], [/dow|wall street|us 30\b/i, 'us30'], [/germany|dax/i, 'de40'], [/ftse|uk 100/i, 'uk100'],
  [/france|cac/i, 'fr40'], [/euro ?stoxx|eu stocks/i, 'eu50'], [/spain|ibex/i, 'es35'], [/italy/i, 'it40'], [/netherlands|aex/i, 'nl25'], [/switzerland|smi/i, 'ch20'], [/japan 225|nikkei/i, 'jp225'], [/hong kong|hang seng/i, 'hk50'],
  [/china a50|china 50/i, 'cn50'], [/australia|asx/i, 'au200'], [/singapore/i, 'sg20'], [/india|nifty/i, 'in50'], [/south africa/i, 'sa40'], [/volatility|\bvix\b/i, 'vix'], [/dollar index/i, 'dxy'], [/taiwan/i, 'tw50'], [/korea/i, 'kr200'],
  [/msci em|emerging/i, 'msciem'], [/msci world/i, 'msciworld'], [/european banks|euro banks/i, 'eubanks'], [/china tech/i, 'chinatech'], [/clean energy/i, 'cleanenergy'],
  [/10.?year.*(us|t-?note)|us.*10.?y/i, 'us10y'], [/2.?year.*us|us.*2.?y/i, 'us2y'], [/30.?year.*us|us.*30.?y|t-?bond/i, 'us30y'], [/gilt/i, 'ukgilt'], [/bund/i, 'eubund'], [/japan.*(bond|jgb)/i, 'japanbond'],
  [/apple/i, 'aapl'], [/tesla/i, 'tsla'], [/nvidia/i, 'nvda'], [/microsoft/i, 'msft'], [/amazon/i, 'amzn'], [/\bmeta\b|facebook/i, 'meta'], [/alphabet|google/i, 'googl'], [/netflix/i, 'nflx'], [/advanced micro|\bamd\b/i, 'amd'],
  [/alibaba/i, 'baba'], [/\bshell\b/i, 'shell'], [/\bbp\b/i, 'bp'], [/hsbc/i, 'hsbc'], [/taiwan semi|tsmc/i, 'tsmc'],
];
const cache = new Map();
export function iconKey(m) {
  const epic = String(m?.epic || '').toUpperCase(), name = String(m?.name || '');
  const ck = `${epic}|${name}`; if (cache.has(ck)) return cache.get(ck);
  const e = epic.replace(/[^A-Z0-9]/g, '');
  let k = ALIAS[e] || null;
  if (!k && /^[A-Z]{6}$/.test(e) && KEYS.has(e.toLowerCase())) k = e.toLowerCase(); // forex pair
  if (!k) { const base = e.replace(/(USDT|USDC|USD)$/, ''); if (base !== e && KEYS.has(base.toLowerCase()) && base.length <= 6) k = ALIAS[base] || base.toLowerCase(); } // crypto (BTCUSD, ETHUSD…)
  if (!k && KEYS.has(e.toLowerCase())) k = e.toLowerCase();
  if (!k) { const hit = BY_NAME.find(([re]) => re.test(name)); if (hit) k = hit[1]; }
  if (k && !KEYS.has(k)) k = null;
  cache.set(ck, k); return k;
}
export const iconSrc = (k) => `/assets/markets/${k}.webp`;
