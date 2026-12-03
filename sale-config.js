/* Premade bundle sale. One switch for the menu, the bag, and checkout.
   DEPLOY PLACEHOLDER: set SALE_ENDS to midnight America/Los_Angeles
   on the day this sale goes live, then prices and the banner follow it.
   PST (UTC-8) midnight is 08:00:00.000Z.
   PDT (UTC-7) midnight is 07:00:00.000Z.
   Example, midnight PT at the end of 4 Dec 2026 (PST): "2026-12-05T08:00:00.000Z"
   Until that value is replaced, the date below keeps the sale visible for review. */
(function (root) {
  'use strict';
  var SALE_ENDS = '2099-01-01T08:00:00.000Z';
  var LABEL = 'Today only, ends at midnight PT';
  var BUNDLES = {
    '10 pics/vids': {list: 10, sale: 5},
    '20 pics/vids': {list: 20, sale: 15},
    '50 pics/vids': {list: 50, sale: 45}
  };
  function endsAt() {
    var ends = Date.parse(SALE_ENDS);
    return Number.isFinite(ends) ? ends : 0;
  }
  function active(now) {
    var when = now == null ? Date.now() : Number(now);
    return when < endsAt();
  }
  function quote(name, now) {
    var row = BUNDLES[name];
    if (!row) return null;
    var on = active(now);
    return {list: row.list, price: on ? row.sale : row.list, onSale: on, label: LABEL};
  }
  root.EVIE_SALE = {SALE_ENDS: SALE_ENDS, LABEL: LABEL, bundles: BUNDLES, active: active, quote: quote};
})(typeof window !== 'undefined' ? window : globalThis);
