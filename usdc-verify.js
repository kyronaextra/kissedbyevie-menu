// Pure USDC payment checks. No network access and no private keys.
// Amounts are base units. USDC has 6 decimals: 1 USDC = 1000000 units.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UsdcVerify = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  var TRANSFER_SELECTOR = 'a9059cbb';

  function normalizeAddress(value) {
    if (typeof value !== 'string') return '';
    var hex = value.toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]{40}$/.test(hex)) return '';
    return '0x' + hex;
  }

  function usdToBaseUnits(amount) {
    var n = typeof amount === 'number' ? amount : Number(String(amount == null ? '' : amount).trim());
    if (!Number.isFinite(n) || n <= 0) return null;
    var cents = Math.round(n * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) return null;
    return BigInt(cents) * 10000n;
  }

  function formatUsdc(units) {
    var value = typeof units === 'bigint' ? units : 0n;
    var negative = value < 0n;
    var abs = negative ? -value : value;
    var whole = abs / 1000000n;
    var frac = (abs % 1000000n).toString().padStart(6, '0');
    var trimmed = frac.replace(/0+$/, '');
    if (trimmed.length < 2) trimmed = frac.slice(0, 2);
    return (negative ? '-' : '') + whole.toString() + '.' + trimmed;
  }

  function encodeUsdcTransfer(recipient, amount) {
    var to = normalizeAddress(recipient);
    if (!to) return null;
    var units;
    try {
      units = typeof amount === 'bigint' ? amount : BigInt(amount);
    } catch (err) {
      return null;
    }
    if (units <= 0n) return null;
    var amountHex = units.toString(16);
    if (amountHex.length > 64) return null;
    return '0x' + TRANSFER_SELECTOR + to.slice(2).padStart(64, '0') + amountHex.padStart(64, '0');
  }

  function parseTxHash(input) {
    var match = String(input || '').match(/0x[a-fA-F0-9]{64}/);
    return match ? match[0] : '';
  }

  function asBaseUnits(value) {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === 'string' && /^[0-9]+$/.test(value)) return BigInt(value);
    return null;
  }

  function receiptSucceeded(status) {
    if (status === true || status === 1 || status === '1' || status === '0x1' || status === '0x01' || status === 'success') return true;
    if (typeof status === 'string' && /^0x[0-9a-fA-F]+$/.test(status)) {
      try { return BigInt(status) === 1n; } catch (err) { return false; }
    }
    return false;
  }

  function addressFromTopic(topic) {
    if (typeof topic !== 'string') return '';
    var hex = topic.toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]{64}$/.test(hex)) return '';
    return '0x' + hex.slice(24);
  }

  function uintFromData(data) {
    if (typeof data !== 'string') return null;
    var hex = data.toLowerCase().replace(/^0x/, '');
    if (!hex || !/^[0-9a-f]+$/.test(hex) || hex.length > 64) return null;
    return BigInt('0x' + hex);
  }

  function verifyUsdcPayment(input) {
    var source = input || {};
    var merchant = normalizeAddress(source.merchant);
    var token = normalizeAddress(source.token);
    if (!merchant || !token) return {ok: false, reason: 'invalid_config', amount: 0n};
    var minAmount = asBaseUnits(source.minAmount);
    if (minAmount == null || minAmount <= 0n) return {ok: false, reason: 'invalid_amount', amount: 0n};
    var receipt = source.receipt || null;
    if (receipt && !receiptSucceeded(receipt.status)) {
      return {ok: false, reason: 'transaction_failed', amount: 0n, minAmount: minAmount, recipient: merchant, token: token};
    }
    var expectedTx = parseTxHash(source.expectedTxHash || '');
    var entries = Array.isArray(source.logs) ? source.logs : (receipt && Array.isArray(receipt.logs) ? receipt.logs : []);
    var total = 0n;
    var count = 0;
    entries.forEach(function (log) {
      if (!log || log.removed === true) return;
      if (expectedTx && log.transactionHash && String(log.transactionHash).toLowerCase() !== expectedTx.toLowerCase()) return;
      if (normalizeAddress(log.address) !== token) return;
      var topics = log.topics || [];
      if (String(topics[0] || '').toLowerCase() !== TRANSFER_TOPIC) return;
      if (addressFromTopic(topics[2]) !== merchant) return;
      var value = uintFromData(log.data);
      if (value == null || value <= 0n) return;
      total += value;
      count += 1;
    });
    var result = {
      ok: false,
      reason: 'no_matching_transfer',
      amount: total,
      minAmount: minAmount,
      recipient: merchant,
      token: token,
      transferCount: count
    };
    if (!count) return result;
    if (total < minAmount) {
      result.reason = 'amount_too_low';
      return result;
    }
    result.ok = true;
    result.reason = 'confirmed';
    return result;
  }

  return {
    TRANSFER_TOPIC: TRANSFER_TOPIC,
    normalizeAddress: normalizeAddress,
    usdToBaseUnits: usdToBaseUnits,
    formatUsdc: formatUsdc,
    encodeUsdcTransfer: encodeUsdcTransfer,
    parseTxHash: parseTxHash,
    verifyUsdcPayment: verifyUsdcPayment
  };
});
