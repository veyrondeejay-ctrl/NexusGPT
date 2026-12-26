import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketAvailability, marketRows } from '../capital/js/market-visibility.js';
const markets = [{epic:'closed', name:'Gold',status:'CLOSED',assetClass:'COMMODITIES'},{epic:'open',name:'Bitcoin',status:'TRADEABLE',assetClass:'CRYPTO'},{epic:'halt',name:'Silver',status:'HALTED',assetClass:'COMMODITIES'},{epic:'unknown',name:'Oil',assetClass:'COMMODITIES'}];
test('open markets precede even favourited closed markets; other statuses are not open', () => {
  const {rows,counts}=marketRows(markets,{favourites:new Set(['closed'])});
  assert.deepEqual(rows.map(x=>x.epic),['open','halt','unknown','closed']);
  assert.deepEqual(counts,{all:4,open:1,closed:1,unavailable:2});
  assert.equal(marketAvailability({status:'SUSPENDED'}).key,'unavailable');
});
test('availability respects category, search and live status changes', () => {
  assert.equal(marketRows(markets,{category:'COMMODITIES',availability:'open'}).rows.length,0);
  assert.equal(marketRows(markets,{search:'gold',availability:'closed'}).rows[0].epic,'closed');
  const updated=markets.map(m=>m.epic==='closed'?{...m,status:'TRADEABLE'}:m);
  assert.equal(marketRows(updated,{category:'COMMODITIES',availability:'open'}).rows[0].epic,'closed');
});
