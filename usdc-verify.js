/* Pure USDC payment checks. No wallet, no network. 6 decimals, always. */
(function (root) {
  'use strict';

  var TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  var TRANSFER_SELECTOR = '0xa9059cbb';
  var UNIT = 1000000n;

  function normalizeAddress(value) {
    var hex = String(value || '').trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(hex)) return '';
    return hex;
  }

  function addressFromTopic(topic) {
    var hex = String(topic || '').toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]{64}$/.test(hex)) return '';
    return normalizeAddress('0x' + hex.slice(24));
  }

  function hexToBigInt(value) {
    var hex = String(value || '').trim().toLowerCase();
    if (!hex || hex === '0x') return 0n;
    if (!/^0x[0-9a-f]+$/.test(hex)) return null;
    return BigInt(hex);
  }

  function usdToUsdcUnits(usd) {
    var cents = Math.round((Number(usd) || 0) * 100);
    if (!Number.isFinite(cents) || cents <= 0) return 0n;
    return BigInt(cents) * 10000n;
  }

  function formatUsdc(units) {
    var value = typeof units === 'bigint' ? units : BigInt(units || 0);
    if (value < 0n) value = 0n;
    var whole = value / UNIT;
    var frac = value % UNIT;
    var cents = frac / 10000n;
    return whole.toString() + '.' + cents.toString().padStart(2, '0');
  }

  function formatUsd(usd) {
    var cents = Math.round((Number(usd) || 0) * 100);
    if (!Number.isFinite(cents) || cents < 0) cents = 0;
    var whole = Math.floor(cents / 100);
    var part = String(cents % 100).padStart(2, '0');
    return '$' + whole + '.' + part;
  }

  function encodeTransfer(to, units) {
    var addr = normalizeAddress(to);
    if (!addr) throw new Error('Bad recipient');
    var amount = typeof units === 'bigint' ? units : BigInt(units || 0);
    if (amount < 0n) throw new Error('Bad amount');
    var hex = amount.toString(16).padStart(64, '0');
    return TRANSFER_SELECTOR + addr.slice(2).padStart(64, '0') + hex;
  }

  function paymentUri(network, units) {
    var merchant = root.EVIE_USDC && root.EVIE_USDC.merchant;
    if (!network || !network.usdc || !network.chainId || !merchant) throw new Error('USDC config missing');
    var amount = typeof units === 'bigint' ? units : BigInt(units || 0);
    return 'ethereum:' + network.usdc + '@' + network.chainId + '/transfer?address=' + merchant + '&uint256=' + amount.toString();
  }

  function expectedForTotal(usd) {
    var cfg = root.EVIE_USDC;
    if (!cfg) throw new Error('USDC config missing');
    var network = cfg.activeNetwork();
    return {
      token: network.usdc,
      merchant: cfg.merchant,
      minAmount: usdToUsdcUnits(usd),
      chainId: network.chainId,
      network: network
    };
  }

  function receiptStatusOk(status) {
    if (status == null || status === '') return true;
    if (typeof status === 'bigint') return status === 1n;
    if (typeof status === 'number') return status === 1;
    var hex = String(status).toLowerCase();
    return hex === '0x1' || hex === '1' || hex === 'true';
  }

  function readLog(log) {
    if (!log) return null;
    var topics = log.topics || [];
    return {
      token: normalizeAddress(log.address),
      topic: String(topics[0] || '').toLowerCase(),
      from: addressFromTopic(topics[1]),
      to: addressFromTopic(topics[2]),
      amount: hexToBigInt(log.data),
      txHash: String(log.transactionHash || log.hash || '')
    };
  }

  function judgeLog(log, expected) {
    var row = readLog(log);
    if (!row || row.topic !== TRANSFER_TOPIC) return { ok: false, reason: 'not-transfer' };
    if (!row.token || row.token !== normalizeAddress(expected.token)) return { ok: false, reason: 'wrong-token' };
    if (!row.to || row.to !== normalizeAddress(expected.merchant)) return { ok: false, reason: 'wrong-recipient' };
    if (row.amount == null) return { ok: false, reason: 'bad-amount' };
    var min = typeof expected.minAmount === 'bigint' ? expected.minAmount : BigInt(expected.minAmount || 0);
    if (min <= 0n) return { ok: false, reason: 'no-price' };
    if (row.amount < min) return { ok: false, reason: 'amount-short', amount: row.amount };
    return { ok: true, reason: 'ok', amount: row.amount, txHash: row.txHash, from: row.from, to: row.to, token: row.token };
  }

  function firstMatch(logs, expected) {
    var list = Array.isArray(logs) ? logs : [];
    var last = { ok: false, reason: 'not-found' };
    for (var i = 0; i < list.length; i++) {
      var judged = judgeLog(list[i], expected);
      if (judged.ok) {
        if (!judged.txHash && list[i].transactionHash) judged.txHash = list[i].transactionHash;
        return judged;
      }
      last = judged;
    }
    return last;
  }

  function verifyReceipt(receipt, expected) {
    if (!receipt) return { ok: false, reason: 'not-found' };
    if (!receiptStatusOk(receipt.status)) return { ok: false, reason: 'failed-tx' };
    var match = firstMatch(receipt.logs || [], expected);
    if (match.ok && !match.txHash) match.txHash = receipt.transactionHash || '';
    return match;
  }

  function blockNumber(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'bigint') return Number(value);
    var text = String(value).trim();
    if (/^0x[0-9a-f]+$/i.test(text)) return parseInt(text, 16);
    if (/^\d+$/.test(text)) return parseInt(text, 10);
    return null;
  }

  function confirmationCount(txBlock, latestBlock) {
    var tx = blockNumber(txBlock);
    var latest = blockNumber(latestBlock);
    if (tx == null || latest == null || latest < tx) return 0;
    return latest - tx + 1;
  }

  /* Amount rule: one transfer >= the displayed total. The page shows the exact
     amount to send. A larger transfer still counts. A smaller one does not. */
  function verifyPayment(input) {
    var expected = input && input.expected;
    if (!expected) return { ok: false, reason: 'not-found' };
    var required = input.requiredConfirmations == null ? 3 : Number(input.requiredConfirmations);
    if (input.chainId != null && Number(input.chainId) !== Number(expected.chainId)) {
      return { ok: false, reason: 'wrong-chain', confirmations: 0, required: required };
    }
    var judged = input.receipt ? verifyReceipt(input.receipt, expected) : judgeLog(input.log, expected);
    if (!judged.ok) return judged;
    var txBlock = input.txBlock != null ? input.txBlock : (input.receipt && input.receipt.blockNumber);
    var have = confirmationCount(txBlock, input.latestBlock);
    if (required > 0 && have < required) {
      return {
        ok: false,
        reason: 'confirming',
        confirmations: have,
        required: required,
        amount: judged.amount,
        txHash: judged.txHash
      };
    }
    judged.confirmations = have;
    judged.required = required;
    return judged;
  }

  root.EVIE_USDC_VERIFY = {
    TRANSFER_TOPIC: TRANSFER_TOPIC,
    TRANSFER_SELECTOR: TRANSFER_SELECTOR,
    normalizeAddress: normalizeAddress,
    addressFromTopic: addressFromTopic,
    usdToUsdcUnits: usdToUsdcUnits,
    formatUsdc: formatUsdc,
    formatUsd: formatUsd,
    encodeTransfer: encodeTransfer,
    paymentUri: paymentUri,
    expectedForTotal: expectedForTotal,
    judgeLog: judgeLog,
    firstMatch: firstMatch,
    verifyReceipt: verifyReceipt,
    confirmationCount: confirmationCount,
    verifyPayment: verifyPayment
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
