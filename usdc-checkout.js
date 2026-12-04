/* Pay with USDC on the checkout page. Funds go wallet-to-merchant. This page never holds them. */
(function () {
  'use strict';
  var cfg = window.EVIE_USDC;
  var verify = window.EVIE_USDC_VERIFY;
  var qr = window.EVIE_USDC_QR;
  var checkout = window.EvieCheckout;
  if (!cfg || !verify || !qr || !checkout) return;

  var $ = function (id) { return document.getElementById(id); };
  var usd = 0;
  var product = 'Your order';
  var paid = false;
  var payer = '';
  var startBlock = 0;
  var startedAt = 0;
  var pollTimer = 0;
  var units = 0n;
  var WAIT_KEY = 'evie-usdc-wait-start';

  function network() { return cfg.activeNetwork(); }
  function note(message) {
    var el = $('usdcNote');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
  }
  function setStep(n) {
    document.querySelectorAll('#usdcSteps .usdc-dot').forEach(function (dot) {
      var step = Number(dot.getAttribute('data-step'));
      dot.classList.toggle('is-on', step === n);
      dot.classList.toggle('is-done', step < n);
    });
  }
  function setStatus(kind, detail) {
    var pill = $('usdcStatus');
    if (!pill) return;
    pill.classList.remove('is-wait', 'is-seen', 'is-paid');
    if (kind === 'seen') {
      var have = detail && detail.confirmations ? detail.confirmations : 0;
      var need = detail && detail.required ? detail.required : (cfg.requiredConfirmations || 3);
      pill.classList.add('is-seen');
      pill.textContent = 'confirming (' + have + '/' + need + ')';
    } else if (kind === 'paid') {
      pill.classList.add('is-paid');
      pill.textContent = 'Paid ✓';
    } else {
      pill.classList.add('is-wait');
      pill.textContent = 'Waiting for payment…';
    }
  }
  function shortAddr(addr) {
    var hex = String(addr || '');
    if (hex.length < 10) return hex;
    return hex.slice(0, 6) + '…' + hex.slice(-4);
  }
  function shortHash(hash) {
    var hex = String(hash || '');
    if (hex.length < 12) return hex;
    return hex.slice(0, 6) + '…' + hex.slice(-4);
  }
  function productLabel(lines) {
    if (!lines || !lines.length) return 'Your order';
    return lines.map(function (line) {
      return (line.qty > 1 ? line.qty + ' × ' : '') + line.name;
    }).join(', ');
  }
  function explorerTx(hash) {
    return network().explorer + '/tx/' + hash;
  }
  function paintAmount() {
    units = verify.usdToUsdcUnits(usd);
    var display = verify.formatUsdc(units);
    var amountEl = $('usdcAmount');
    if (amountEl) amountEl.textContent = display + ' USDC';
    var quiet = $('usdcQuiet');
    if (quiet) quiet.textContent = '= ' + verify.formatUsd(usd) + ' · ' + network().quietName;
    var nameEl = $('usdcProduct');
    if (nameEl) nameEl.textContent = product;
    var addr = $('usdcAddr');
    if (addr) addr.textContent = shortAddr(cfg.merchant);
    var box = $('usdcQr');
    if (box && units > 0n) box.innerHTML = qr.toSvg(verify.paymentUri(network(), units));
    else if (box) box.innerHTML = '';
    var pay = $('usdcConnect');
    if (pay) pay.disabled = units <= 0n;
  }
  function sync(detail) {
    if (paid) return;
    usd = detail && Number(detail.usd) || 0;
    product = productLabel(detail && detail.lines);
    paintAmount();
  }
  function armWait() {
    if (!startedAt) {
      try {
        var saved = Number(sessionStorage.getItem(WAIT_KEY) || 0);
        startedAt = saved > 0 ? saved : Date.now();
        sessionStorage.setItem(WAIT_KEY, String(startedAt));
      } catch (err) {
        startedAt = Date.now();
      }
    }
    if (!pollTimer) pollTimer = window.setInterval(function () { poll().catch(function () {}); }, 12000);
    window.setTimeout(refreshStill, 1000);
  }
  function refreshStill() {
    var el = $('usdcStill');
    if (!el || paid) return;
    el.hidden = !(startedAt && Date.now() - startedAt >= cfg.waitMs);
  }
  function onMethod(on) {
    if (!on || paid) return;
    setStep(1);
    setStatus('wait');
    if (!window.ethereum && $('usdcNoWallet')) $('usdcNoWallet').hidden = false;
    armWait();
    rememberBlock();
  }
  function rememberBlock() {
    if (startBlock) return;
    rpc('eth_blockNumber', []).then(function (hex) {
      startBlock = parseInt(hex, 16) || 0;
    }).catch(function () {});
  }
  function rpc(method, params) {
    return fetch(network().rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params })
    }).then(function (res) { return res.json(); }).then(function (body) {
      if (!body || body.error) throw new Error((body && body.error && body.error.message) || 'RPC error');
      return body.result;
    });
  }
  function expected() {
    return verify.expectedForTotal(usd);
  }
  function pickLog(logs) {
    var want = expected();
    var list = (logs || []).filter(function (log) {
      if (!startBlock || !log.blockNumber) return true;
      return parseInt(log.blockNumber, 16) >= startBlock;
    });
    if (payer) {
      for (var i = 0; i < list.length; i++) {
        var mine = verify.judgeLog(list[i], want);
        if (mine.ok && mine.from === payer) return mine;
      }
    }
    return verify.firstMatch(list, want);
  }
  function showExplorer(hash) {
    var link = $('usdcExplorer');
    if (!link || !hash) return;
    link.hidden = false;
    link.href = explorerTx(hash);
  }
  function markPaid(judged, hash) {
    if (paid) return;
    paid = true;
    window.clearInterval(pollTimer);
    var tx = hash || judged.txHash;
    setStep(3);
    setStatus('paid');
    showExplorer(tx);
    var flow = $('usdcFlow');
    var receipt = $('usdcReceipt');
    if (flow) flow.hidden = true;
    if (receipt) {
      receipt.hidden = false;
      receipt.classList.add('is-in');
    }
    var still = $('usdcStill');
    if (still) still.hidden = true;
    if ($('usdcReceiptAmount')) $('usdcReceiptAmount').textContent = 'Paid ✓ ' + verify.formatUsdc(judged.amount || units) + ' USDC';
    if ($('usdcReceiptProduct')) $('usdcReceiptProduct').textContent = product;
    if ($('usdcReceiptTime')) $('usdcReceiptTime').textContent = new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    if ($('usdcReceiptHash')) $('usdcReceiptHash').textContent = shortHash(tx);
    var link = explorerTx(tx);
    if ($('usdcReceiptLink')) $('usdcReceiptLink').dataset.link = link;
    var text = 'Paid ' + verify.formatUsdc(judged.amount || units) + ' USDC\n' + product + '\n' + link;
    var tg = $('usdcTelegram');
    if (tg) tg.href = cfg.telegram + '?text=' + encodeURIComponent(text);
    note('');
  }
  function explain(reason) {
    if (reason === 'failed-tx') return 'That transaction did not succeed.';
    if (reason === 'wrong-token' || reason === 'wrong-recipient' || reason === 'amount-short') {
      return 'That transaction isn’t a USDC payment to this checkout for the full amount.';
    }
    if (reason === 'wrong-chain') return 'That transaction is not on Base.';
    if (reason === 'not-found') return 'I couldn’t find that transaction on ' + network().name + '.';
    return 'I couldn’t confirm that payment on ' + network().name + '.';
  }
  async function judgeOnChain(receipt) {
    var latest = await rpc('eth_blockNumber', []);
    return verify.verifyPayment({
      receipt: receipt,
      expected: expected(),
      chainId: network().chainId,
      txBlock: receipt && receipt.blockNumber,
      latestBlock: latest,
      requiredConfirmations: cfg.requiredConfirmations
    });
  }
  async function checkHash(hash) {
    var receipt = await rpc('eth_getTransactionReceipt', [hash]);
    showExplorer(hash);
    if (!receipt) {
      setStatus('seen', { confirmations: 0, required: cfg.requiredConfirmations || 3 });
      return;
    }
    var judged = await judgeOnChain(receipt);
    if (judged.ok) markPaid(judged, hash);
    else if (judged.reason === 'confirming') setStatus('seen', judged);
    else note(explain(judged.reason));
  }
  async function poll() {
    refreshStill();
    if (paid || units <= 0n) return;
    var want = expected();
    var pending = $('usdcHash') && $('usdcHash').value.trim();
    if (/^0x[0-9a-fA-F]{64}$/.test(pending)) {
      await checkHash(pending);
      if (paid) return;
    }
    var latestHex = await rpc('eth_blockNumber', []);
    var latest = parseInt(latestHex, 16) || 0;
    var from = startBlock || Math.max(0, latest - 1500);
    var logs = await rpc('eth_getLogs', [{
      address: want.network.usdc,
      fromBlock: '0x' + from.toString(16),
      toBlock: 'latest',
      topics: [verify.TRANSFER_TOPIC, null, '0x' + cfg.merchant.slice(2).toLowerCase().padStart(64, '0')]
    }]);
    var match = pickLog(logs);
    if (!match.ok) return;
    showExplorer(match.txHash);
    await checkHash(match.txHash);
  }
  function errorCode(err) {
    if (!err) return 0;
    if (err.code) return err.code;
    if (err.data && err.data.originalError) return err.data.originalError.code || 0;
    return 0;
  }
  async function ensureChain(eth, net) {
    var current = await eth.request({ method: 'eth_chainId' });
    if (parseInt(current, 16) === net.chainId) return;
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: net.chainIdHex }] });
    } catch (err) {
      if (errorCode(err) !== 4902) throw err;
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: net.chainIdHex,
          chainName: net.name,
          nativeCurrency: net.nativeCurrency,
          rpcUrls: [net.rpc],
          blockExplorerUrls: [net.explorer]
        }]
      });
    }
  }
  async function connectAndPay() {
    setStep(2);
    if (units <= 0n) {
      note('Add something to your bag first.');
      return;
    }
    var eth = window.ethereum;
    if (!eth) {
      note('No wallet? Copy the address instead');
      return;
    }
    var button = $('usdcConnect');
    if (button) button.disabled = true;
    try {
      var accounts = await eth.request({ method: 'eth_requestAccounts' });
      payer = String(accounts && accounts[0] || '').toLowerCase();
      if (!payer) throw new Error('No account');
      var net = network();
      await ensureChain(eth, net);
      var chainId = parseInt(await eth.request({ method: 'eth_chainId' }), 16);
      if (chainId !== net.chainId) {
        note('Switch the wallet to ' + net.name + ' before paying.');
        return;
      }
      var balanceHex = await eth.request({
        method: 'eth_call',
        params: [{ to: net.usdc, data: '0x70a08231' + payer.slice(2).padStart(64, '0') }, 'latest']
      });
      if (BigInt(balanceHex) < units) {
        note('This wallet doesn’t have enough USDC on ' + net.name + '.');
        return;
      }
      var gasHex = await eth.request({ method: 'eth_getBalance', params: [payer, 'latest'] });
      if (BigInt(gasHex) === 0n) {
        note('This wallet needs a little ETH on ' + net.name + ' for the network fee.');
        return;
      }
      var hash = await eth.request({
        method: 'eth_sendTransaction',
        params: [{
          from: payer,
          to: net.usdc,
          data: verify.encodeTransfer(cfg.merchant, units),
          value: '0x0'
        }]
      });
      setStatus('seen');
      showExplorer(hash);
      if ($('usdcHash')) $('usdcHash').value = hash;
      note('');
      await checkHash(hash);
    } catch (err) {
      if (errorCode(err) === 4001) note('Wallet closed before the payment was sent.');
      else note(err && err.message ? err.message : 'The wallet didn’t send the payment.');
    } finally {
      if (button) button.disabled = units <= 0n;
    }
  }
  function copy(value, message) {
    if (checkout && document.getElementById('toast')) {
      var amount = value;
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(amount).then(function () {
          var toast = $('toast');
          toast.textContent = message;
          toast.classList.add('show');
          window.clearTimeout(copy._t);
          copy._t = window.setTimeout(function () { toast.classList.remove('show'); }, 1600);
        }).catch(function () { note('Copy unavailable'); });
        return;
      }
    }
    note('Copy unavailable');
  }

  window.EVIE_USDC_UI = {
    sync: sync,
    onMethod: onMethod,
    showPaidPreview: function (sample) {
      var row = sample || { amount: units || 10000000n, txHash: '0x' + 'ab'.repeat(32) };
      markPaid(row, row.txHash);
    }
  };

  document.querySelectorAll('[data-select="usdc"]').forEach(function (btn) {
    btn.addEventListener('click', function () { onMethod(true); });
  });
  if ($('usdcCopyAmount')) $('usdcCopyAmount').addEventListener('click', function () {
    copy(verify.formatUsdc(units), 'Amount copied');
  });
  if ($('usdcCopyAddr')) $('usdcCopyAddr').addEventListener('click', function () {
    setStep(2);
    copy(cfg.merchant, 'Address copied');
  });
  if ($('usdcConnect')) $('usdcConnect').addEventListener('click', function () { connectAndPay(); });
  if ($('usdcManual')) $('usdcManual').addEventListener('click', function () {
    setStep(2);
    note('Send the exact amount to the address above.');
    var hash = $('usdcHash');
    if (hash) hash.focus();
  });
  if ($('usdcCheck')) $('usdcCheck').addEventListener('click', function () {
    var hash = ($('usdcHash') && $('usdcHash').value || '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      note('Paste the full transaction hash from your wallet.');
      return;
    }
    setStep(2);
    setStatus('seen');
    checkHash(hash).catch(function () { note(explain('not-found')); });
  });
  if ($('usdcHash')) $('usdcHash').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('usdcCheck').click();
    }
  });
  if ($('usdcReceiptLink')) $('usdcReceiptLink').addEventListener('click', function () {
    copy($('usdcReceiptLink').dataset.link || '', 'Receipt link copied');
  });

  var initialLines = Array.prototype.map.call(document.querySelectorAll('#selectedSummary h3'), function (node) {
    return { name: node.textContent, qty: 1 };
  });
  sync({ usd: checkout.total(), lines: initialLines });
  if (!window.ethereum && $('usdcNoWallet')) $('usdcNoWallet').hidden = false;
  if (checkout.state && checkout.state().method === 'usdc') onMethod(true);
})();
