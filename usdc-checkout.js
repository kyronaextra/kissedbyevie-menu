// Pay with USDC on the checkout page.
// The buyer signs from their own wallet. This file never holds a key,
// and the merchant address comes only from USDC_CHECKOUT.
(function () {
  'use strict';
  var config = window.USDC_CHECKOUT;
  var verify = window.UsdcVerify;
  if (!config || !verify || !config.merchant) return;

  var MERCHANT = config.merchant;
  var account = '';
  var drawnUri = '';

  function $(id) { return document.getElementById(id); }
  function network() { return config.activeNetwork(); }
  function orderTotal() {
    if (window.EvieCheckout && window.EvieCheckout.total) return window.EvieCheckout.total();
    return 0;
  }
  function method() {
    if (window.EvieCheckout && window.EvieCheckout.state) return window.EvieCheckout.state().method;
    return '';
  }
  function toast(message) {
    var el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }
  function copyText(value, message) {
    function fallback() {
      var temp = document.createElement('textarea');
      temp.value = value;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      temp.remove();
      toast(ok ? message : 'Copy failed. Select the address and copy it.');
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(value).then(function () { toast(message); }, fallback);
      return;
    }
    fallback();
  }
  function setStatus(message, kind) {
    var el = $('usdcStatus');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-ok', kind === 'ok');
    el.classList.toggle('is-bad', kind === 'bad');
  }
  function showExplorer(hash) {
    var slot = $('usdcExplorer');
    if (!slot) return;
    var current = network();
    slot.hidden = false;
    slot.replaceChildren();
    var link = document.createElement('a');
    link.href = current.explorerTxBase + hash;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'View on Basescan';
    slot.append(document.createTextNode('Transaction: '), link);
  }
  function showTelegram(txUrl) {
    var slot = $('usdcTelegram');
    if (!slot) return;
    slot.hidden = false;
    slot.replaceChildren();
    slot.append(document.createTextNode('Send this transaction link to '));
    var tg = document.createElement('a');
    tg.href = config.telegramUrl;
    tg.target = '_blank';
    tg.rel = 'noopener noreferrer';
    tg.textContent = 'Telegram t.me/' + config.telegramHandle;
    slot.append(tg, document.createTextNode(' to receive your content. '));
    var tx = document.createElement('a');
    tx.href = txUrl;
    tx.target = '_blank';
    tx.rel = 'noopener noreferrer';
    tx.textContent = txUrl;
    slot.append(tx);
  }
  function paymentUri(current, units) {
    return 'ethereum:' + current.usdc + '@' + current.chainId + '/transfer?address=' + MERCHANT + '&uint256=' + units.toString();
  }
  function drawQr(uri) {
    var canvas = $('usdcQrCanvas');
    if (!canvas) return;
    if (!uri || typeof window.qrcode !== 'function') {
      var blank = canvas.getContext('2d');
      if (blank) blank.clearRect(0, 0, canvas.width, canvas.height);
      drawnUri = '';
      return;
    }
    try {
    if (uri === drawnUri) return;
    var qr = window.qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    var count = qr.getModuleCount();
    var scale = 4;
    var margin = 4;
    var size = (count + margin * 2) * scale;
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#1a0b16';
    for (var row = 0; row < count; row += 1) {
      for (var col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) ctx.fillRect((col + margin) * scale, (row + margin) * scale, scale, scale);
      }
    }
    drawnUri = uri;
    } catch (err) {
      drawnUri = '';
    }
  }
  function sameChain(value, chainId) {
    try { return BigInt(value) === BigInt(chainId); } catch (err) { return false; }
  }
  function errorCode(err) {
    if (!err) return 0;
    if (typeof err.code === 'number') return err.code;
    if (err.data && err.data.originalError && typeof err.data.originalError.code === 'number') return err.data.originalError.code;
    return 0;
  }
  function walletErrorText(err) {
    if (errorCode(err) === 4001) return 'The wallet closed the request. Nothing was sent.';
    if (err && err.message) return err.message;
    return 'The wallet request did not finish.';
  }
  async function rpc(method, params) {
    var urls = network().rpcUrls || [];
    var last = null;
    for (var i = 0; i < urls.length; i += 1) {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 12000);
      try {
        var response = await fetch(urls[i], {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({jsonrpc: '2.0', id: 1, method: method, params: params}),
          signal: controller.signal
        });
        if (!response.ok) throw new Error('The Base network request failed.');
        var body = await response.json();
        if (!body || body.error) throw new Error((body && body.error && body.error.message) || 'The Base network request failed.');
        return body.result;
      } catch (err) {
        last = err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last || new Error('The Base network request failed.');
  }
  async function ensureChain(ethereum, current) {
    var hexId = '0x' + current.chainId.toString(16);
    var now = await ethereum.request({method: 'eth_chainId'});
    if (sameChain(now, current.chainId)) return;
    try {
      await ethereum.request({method: 'wallet_switchEthereumChain', params: [{chainId: hexId}]});
    } catch (err) {
      if (errorCode(err) !== 4902) throw err;
      await ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: hexId,
          chainName: current.name,
          nativeCurrency: current.nativeCurrency,
          rpcUrls: current.rpcUrls,
          blockExplorerUrls: [current.explorerBase]
        }]
      });
      var added = await ethereum.request({method: 'eth_chainId'});
      if (!sameChain(added, current.chainId)) {
        await ethereum.request({method: 'wallet_switchEthereumChain', params: [{chainId: hexId}]});
      }
    }
    var after = await ethereum.request({method: 'eth_chainId'});
    if (!sameChain(after, current.chainId)) {
      throw new Error('Switch the wallet to ' + current.name + ' before sending USDC.');
    }
  }
  function encodeBalanceOf(owner) {
    var addr = verify.normalizeAddress(owner);
    if (!addr) return null;
    return '0x70a08231' + addr.slice(2).padStart(64, '0');
  }
  async function readBalance(current, owner) {
    var data = encodeBalanceOf(owner);
    if (!data) return 0n;
    var hex = await rpc('eth_call', [{to: current.usdc, data: data}, 'latest']);
    return BigInt(hex || '0x0');
  }
  function sync() {
    var current = network();
    var units = verify.usdToBaseUnits(orderTotal());
    var amountText = units ? verify.formatUsdc(units) + ' USDC' : '0.00 USDC';
    var amountNode = $('usdcAmount');
    var inline = $('usdcAmountInline');
    if (amountNode) amountNode.textContent = amountText;
    if (inline) inline.textContent = amountText;
    var merchantNode = $('usdcMerchant');
    if (merchantNode) merchantNode.textContent = MERCHANT;
    var chainNode = $('usdcChain');
    if (chainNode) {
      chainNode.replaceChildren(
        document.createTextNode(current.name + ' · chain ' + current.chainId),
        document.createElement('br'),
        document.createTextNode('USDC ' + current.usdc)
      );
    }
    var banner = $('usdcTestBanner');
    if (banner) {
      banner.hidden = !current.testnet;
      banner.textContent = 'TEST MODE. This checkout is on ' + current.name + '. Payments here are testnet USDC, not real money.';
    }
    var notice = $('usdcNotice');
    if (notice && !current.testnet) {
      notice.textContent = 'Crypto payments are final and cannot be reversed. This checkout is on Base mainnet. Send real USDC on Base only. ETH, or USDC on any other network, will not complete this order.';
    }
    var finalLabel = $('usdcFinalText');
    if (finalLabel) {
      finalLabel.textContent = current.testnet
        ? 'I understand this is testnet USDC and that crypto payments are final.'
        : 'I understand I am sending real USDC and that crypto payments are final.';
    }
    var hint = $('usdcQrHint');
    if (hint) {
      hint.textContent = units
        ? 'The QR code starts a ' + verify.formatUsdc(units) + ' USDC transfer on ' + current.name + '. If your wallet only reads an address, copy the merchant address and send USDC yourself. Do not send ETH.'
        : 'Add an item to see the exact USDC amount and payment QR code.';
    }
    drawQr(units ? paymentUri(current, units) : '');
    var send = $('usdcSend');
    var ready = !!(units && account && $('usdcFinal') && $('usdcFinal').checked);
    if (send) {
      send.disabled = !ready;
      send.textContent = units ? 'Send ' + verify.formatUsdc(units) + ' USDC' : 'Send USDC';
    }
    var who = $('usdcAccount');
    if (who) {
      who.hidden = !account;
      who.textContent = account ? 'Connected ' + account : '';
    }
    var proof = $('usdcProofNote');
    if (proof) proof.hidden = method() !== 'usdc';
    var agree = $('payAgreementText');
    if (agree) {
      agree.textContent = method() === 'usdc'
        ? 'A USDC transfer is final once you confirm it in your wallet. Evie reviews the order before sending content.'
        : 'Nothing is charged until Evie confirms your total.';
    }
  }
  async function connect() {
    var ethereum = window.ethereum;
    if (!ethereum || typeof ethereum.request !== 'function') {
      setStatus('No browser wallet was found. Copy the address and the amount, then send USDC from your own wallet on ' + network().name + '.', 'bad');
      return;
    }
    try {
      var accounts = await ethereum.request({method: 'eth_requestAccounts'});
      account = (accounts && accounts[0]) || '';
      if (!verify.normalizeAddress(account)) throw new Error('The wallet did not share an account.');
      await ensureChain(ethereum, network());
      setStatus('Wallet connected on ' + network().name + '. Check the box, then send USDC. Your wallet will ask you to confirm.', '');
      sync();
    } catch (err) {
      setStatus(walletErrorText(err), 'bad');
    }
  }
  async function send() {
    var current = network();
    var units = verify.usdToBaseUnits(orderTotal());
    if (!units) {
      setStatus('Add an item before sending USDC.', 'bad');
      return;
    }
    if (!$('usdcFinal') || !$('usdcFinal').checked) {
      setStatus('Check the box to confirm you understand this crypto payment is final.', 'bad');
      return;
    }
    var ethereum = window.ethereum;
    if (!ethereum || typeof ethereum.request !== 'function') {
      setStatus('No browser wallet was found. Copy the address and the amount instead.', 'bad');
      return;
    }
    var button = $('usdcSend');
    if (button) button.disabled = true;
    try {
      if (!account) {
        var accounts = await ethereum.request({method: 'eth_requestAccounts'});
        account = (accounts && accounts[0]) || '';
      }
      await ensureChain(ethereum, current);
      var chainNow = await ethereum.request({method: 'eth_chainId'});
      if (!sameChain(chainNow, current.chainId)) {
        throw new Error('The wallet is not on ' + current.name + '. The transfer was not sent.');
      }
      var balance = await readBalance(current, account);
      if (balance < units) {
        var need = verify.formatUsdc(units);
        var have = verify.formatUsdc(balance);
        var faucet = current.testnet ? ' Testnet USDC is available from faucet.circle.com. You also need a little testnet ETH for the network fee.' : '';
        throw new Error('This wallet has ' + have + ' USDC on ' + current.name + '. This order needs ' + need + ' USDC.' + faucet);
      }
      var data = verify.encodeUsdcTransfer(MERCHANT, units);
      if (!data) throw new Error('The transfer could not be prepared.');
      var gasHex = await rpc('eth_estimateGas', [{from: account, to: current.usdc, data: data, value: '0x0'}]);
      var priceHex = await rpc('eth_gasPrice', []);
      var ethHex = await rpc('eth_getBalance', [account, 'latest']);
      if (BigInt(ethHex || '0x0') < BigInt(gasHex) * BigInt(priceHex)) {
        throw new Error('This wallet needs a little ETH on ' + current.name + ' for the network fee. USDC does not pay gas.');
      }
      setStatus('Confirm ' + verify.formatUsdc(units) + ' USDC to ' + MERCHANT + ' in your wallet. Crypto payments are final.', '');
      var hash = await ethereum.request({
        method: 'eth_sendTransaction',
        params: [{from: account, to: current.usdc, data: data, value: '0x0'}]
      });
      var parsed = verify.parseTxHash(hash);
      if (!parsed) throw new Error('The wallet did not return a transaction hash.');
      var field = $('usdcTxHash');
      if (field) field.value = parsed;
      showExplorer(parsed);
      setStatus('Submitted. Waiting for the receipt on ' + current.name + ' before this counts as paid.', '');
      await confirmHash(parsed);
    } catch (err) {
      setStatus(walletErrorText(err), 'bad');
    } finally {
      sync();
    }
  }
  async function loadEvidence(current, hash) {
    var receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (!receipt) return {receipt: null, logs: []};
    var logs = Array.isArray(receipt.logs) ? receipt.logs : [];
    if (!logs.length && receipt.blockNumber) {
      var fetched = await rpc('eth_getLogs', [{
        address: current.usdc,
        fromBlock: receipt.blockNumber,
        toBlock: receipt.blockNumber,
        topics: [verify.TRANSFER_TOPIC, null, '0x' + MERCHANT.toLowerCase().slice(2).padStart(64, '0')]
      }]);
      logs = (fetched || []).filter(function (log) {
        return String(log.transactionHash || '').toLowerCase() === hash.toLowerCase();
      });
    }
    return {receipt: receipt, logs: logs};
  }
  function describe(result, current) {
    if (result.ok) {
      var prefix = current.testnet
        ? 'TEST MODE. Confirmed on ' + current.name + '. This is testnet USDC, not real money. '
        : 'Confirmed on ' + current.name + '. ';
      return {kind: 'ok', text: prefix + 'The merchant wallet received ' + verify.formatUsdc(result.amount) + ' USDC.'};
    }
    if (result.reason === 'amount_too_low') {
      return {kind: 'bad', text: 'This transaction paid ' + verify.formatUsdc(result.amount) + ' USDC to the merchant wallet. This order needs ' + verify.formatUsdc(result.minAmount) + ' USDC.'};
    }
    if (result.reason === 'transaction_failed') {
      return {kind: 'bad', text: 'This transaction failed on-chain. It did not pay this order.'};
    }
    return {kind: 'bad', text: 'This transaction does not include a USDC transfer to the merchant wallet on ' + current.name + '.'};
  }
  async function confirmHash(raw) {
    var current = network();
    var hash = verify.parseTxHash(raw);
    var slot = $('usdcTelegram');
    if (slot) slot.hidden = true;
    if (!hash) {
      setStatus('Paste the transaction hash, or a Basescan link that contains it.', 'bad');
      return;
    }
    var units = verify.usdToBaseUnits(orderTotal());
    if (!units) {
      setStatus('Add an item before confirming a USDC payment.', 'bad');
      return;
    }
    showExplorer(hash);
    setStatus('Checking this transaction on ' + current.name + '…', '');
    try {
      var evidence = await loadEvidence(current, hash);
      if (!evidence.receipt) {
        setStatus('No confirmed receipt for that hash on ' + current.name + '. If you just sent it, wait and check again. USDC on another network does not count.', '');
        return;
      }
      var result = verify.verifyUsdcPayment({
        receipt: evidence.receipt,
        logs: evidence.logs,
        merchant: MERCHANT,
        token: current.usdc,
        minAmount: units,
        expectedTxHash: hash
      });
      var message = describe(result, current);
      setStatus(message.text, message.kind);
      if (result.ok) showTelegram(current.explorerTxBase + hash);
    } catch (err) {
      setStatus('The network request failed, so this payment is not confirmed. Try again in a moment.', 'bad');
    }
  }

  var connectBtn = $('usdcConnect');
  if (connectBtn) connectBtn.addEventListener('click', connect);
  var sendBtn = $('usdcSend');
  if (sendBtn) sendBtn.addEventListener('click', send);
  var checkBtn = $('usdcCheck');
  if (checkBtn) checkBtn.addEventListener('click', function () {
    confirmHash(($('usdcTxHash') && $('usdcTxHash').value) || '');
  });
  var hashField = $('usdcTxHash');
  if (hashField) hashField.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    confirmHash(hashField.value);
  });
  var copyAddress = $('usdcCopyAddress');
  if (copyAddress) copyAddress.addEventListener('click', function () { copyText(MERCHANT, 'Merchant address copied'); });
  var copyAmount = $('usdcCopyAmount');
  if (copyAmount) copyAmount.addEventListener('click', function () {
    var units = verify.usdToBaseUnits(orderTotal());
    if (!units) {
      toast('Add an item first');
      return;
    }
    copyText(verify.formatUsdc(units), 'USDC amount copied');
  });
  var finalBox = $('usdcFinal');
  if (finalBox) finalBox.addEventListener('change', sync);
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on('accountsChanged', function (accounts) {
      account = (accounts && accounts[0]) || '';
      sync();
    });
    window.ethereum.on('chainChanged', function () { sync(); });
  }
  window.EvieUsdc = {sync: sync, merchant: MERCHANT};
  sync();
})();
