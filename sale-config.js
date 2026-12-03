/* Premade bundle sale. One switch for the menu, the bag, and checkout.
   SALE_ENDS is midnight America/Los_Angeles on 2 Dec 2026 (PST, 08:00Z).
   After that instant the banner hides and the bundles return to $10/$20/$50.
   The same timestamp is in supabase/functions/evie-order-request/index.ts. */
(function (root) {
  'use strict';
  var SALE_ENDS = '2026-12-03T08:00:00.000Z';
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
