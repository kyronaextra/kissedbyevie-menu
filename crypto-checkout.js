// Base Sepolia USDC checkout. Keys stay in the visitor's wallet.
(function () {
  'use strict';
  var cfg = window.EVIE_USDC || {};
  var announced = [];
  var provider = null;
  var account = '';
  var invoice = null;
  var pollTimer = 0;
  var clockTimer = 0;
  var STORE = 'evie-usdc-invoice-v1';
  var USDC = String(cfg.usdc || '0x036CbD53842c5426634e7929541eC2318f3dCF7e').toLowerCase();

  window.addEventListener('eip6963:announceProvider', function (event) {
    if (event.detail && event.detail.provider && event.detail.info) announced.push(event.detail);
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  function $(id) { return document.getElementById(id); }
  function setStatus(text) {
    var el = $('usdcStatus');
    if (el) el.textContent = text || '';
  }
  function setError(text) {
    var el = $('usdcError');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
  }
  function gatesOpen() {
    return !!($('usdcAdult') && $('usdcAdult').checked && $('usdcFinal') && $('usdcFinal').checked);
  }
  function syncButtons() {
    var open = gatesOpen();
    document.querySelectorAll('[data-usdc-connect]').forEach(function (button) {
      button.disabled = !open;
    });
    if ($('usdcCreate')) $('usdcCreate').disabled = !open || !account;
    if ($('usdcSend')) $('usdcSend').disabled = !open || !account || !invoice;
  }
  function memberToken() {
    try {
      var raw = localStorage.getItem('sb-cmjhecwwjoeqpcownkol-auth-token');
      if (!raw) return '';
      var parsed = JSON.parse(raw);
      return parsed.access_token || (parsed.currentSession && parsed.currentSession.access_token) || '';
    } catch (err) {
      return '';
    }
  }
  function headers() {
    var out = {'content-type': 'application/json'};
    if (window.EVIE_SUPABASE_PUBLISHABLE_KEY) out.apikey = window.EVIE_SUPABASE_PUBLISHABLE_KEY;
    var session = memberToken();
    if (session) out['x-evie-session'] = session;
    return out;
  }
  function providerFor(rdns) {
    for (var i = 0; i < announced.length; i += 1) {
      if (announced[i].info && announced[i].info.rdns === rdns) return announced[i].provider;
    }
    return null;
  }
  function remember(next) {
    invoice = next;
    try { sessionStorage.setItem(STORE, JSON.stringify(next)); } catch (err) { /* private mode */ }
  }
  function loadStored() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(STORE) || '');
      var payload = window.EvieCheckout && window.EvieCheckout.orderPayload && window.EvieCheckout.orderPayload();
      if (!parsed || !payload || parsed.request_id !== payload.request_id) return null;
      if (parsed.expires_at && Date.parse(parsed.expires_at) <= Date.now()) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }
  function renderInvoice() {
    var box = $('usdcInvoice');
    if (!box) return;
    if (!invoice) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    if ($('usdcAmount')) $('usdcAmount').textContent = invoice.amount_display || invoice.amount_base;
    if ($('usdcPayTo')) $('usdcPayTo').textContent = invoice.pay_to || '';
    if ($('usdcToken')) $('usdcToken').textContent = invoice.token || USDC;
    tick();
    syncButtons();
  }
  function tick() {
    var el = $('usdcExpiry');
    if (!el || !invoice || !invoice.expires_at) return;
    var left = Date.parse(invoice.expires_at) - Date.now();
    if (left <= 0) {
      el.textContent = 'expired';
      setError('This invoice expired. Create a new one before you send USDC.');
      return;
    }
    var minutes = Math.floor(left / 60000);
    var seconds = Math.floor((left % 60000) / 1000);
    el.textContent = minutes + ':' + String(seconds).padStart(2, '0');
  }
  async function loadViem() {
    return import('https://esm.sh/viem@2.21.54');
  }
  async function coinbaseProvider() {
    var mod = await import('https://esm.sh/@coinbase/wallet-sdk@3.9.3');
    var SDK = mod.CoinbaseWalletSDK || mod.default;
    var sdk = new SDK({appName: 'Kissed by Evie', appLogoUrl: location.origin + '/favicon.ico'});
    return sdk.makeWeb3Provider(cfg.rpcUrl || 'https://sepolia.base.org', 84532);
  }
  async function walletConnectProvider() {
    if (!cfg.walletConnectProjectId) {
      throw new Error('WalletConnect needs a project id in crypto-config.js. MetaMask, Phantom, and Coinbase Wallet still work.');
    }
    var mod = await import('https://esm.sh/@walletconnect/ethereum-provider@2.17.0');
    var EthereumProvider = mod.EthereumProvider || mod.default;
    var next = await EthereumProvider.init({
      projectId: cfg.walletConnectProjectId,
      chains: [84532],
      showQrModal: true,
      rpcMap: {84532: cfg.rpcUrl || 'https://sepolia.base.org'},
      metadata: {
        name: 'Kissed by Evie',
        description: 'Base Sepolia USDC checkout',
        url: location.origin,
        icons: [location.origin + '/favicon.ico']
      }
    });
    await next.connect();
    return next;
  }
  async function pickProvider(kind) {
    if (kind === 'phantom') {
      return (window.phantom && window.phantom.ethereum) || providerFor('app.phantom');
    }
    if (kind === 'coinbase') {
      return providerFor('com.coinbase.wallet') || coinbaseProvider();
    }
    if (kind === 'walletconnect') return walletConnectProvider();
    return providerFor('io.metamask') || window.ethereum || null;
  }
  async function ensureChain(ethereum) {
    var chainId = await ethereum.request({method: 'eth_chainId'});
    if (String(chainId).toLowerCase() === '0x14a34') return;
    try {
      await ethereum.request({method: 'wallet_switchEthereumChain', params: [{chainId: '0x14a34'}]});
    } catch (err) {
      if (!err || (err.code !== 4902 && err.code !== -32603)) throw err;
      await ethereum.request({method: 'wallet_addEthereumChain', params: [{
        chainId: '0x14a34',
        chainName: 'Base Sepolia',
        nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18},
        rpcUrls: [cfg.rpcUrl || 'https://sepolia.base.org'],
        blockExplorerUrls: ['https://sepolia.basescan.org']
      }]});
    }
  }
  async function connect(kind) {
    setError('');
    if (!gatesOpen()) {
      setError('Confirm you are 18 or older and that all sales are final before connecting a wallet.');
      return;
    }
    setStatus('Waiting for the wallet…');
    var next = await pickProvider(kind);
    if (!next) {
      setStatus('');
      setError(kind === 'phantom'
        ? 'Phantom’s EVM wallet is not available in this browser.'
        : 'No browser wallet was found. Try MetaMask, Phantom, Coinbase Wallet, or WalletConnect.');
      return;
    }
    if (kind === 'walletconnect' || kind === 'coinbase') provider = next;
    else provider = next;
    var accounts = await provider.request({method: 'eth_requestAccounts'});
    account = accounts && accounts[0] ? accounts[0] : '';
    if (!account) throw new Error('The wallet did not share an account.');
    await ensureChain(provider);
    if ($('usdcAccount')) {
      $('usdcAccount').hidden = false;
      $('usdcAccount').textContent = 'Connected ' + account;
    }
    setStatus('Wallet connected on Base Sepolia. Create the invoice, then send the exact amount.');
    syncButtons();
  }
  async function createInvoice() {
    setError('');
    if (!window.EvieCheckout || !window.EvieCheckout.orderPayload) {
      setError('Checkout is still loading.');
      return;
    }
    var payload = window.EvieCheckout.orderPayload();
    payload.action = 'create';
    if (!payload.adult_confirmed || !payload.sales_final_accepted) {
      setError('Confirm you are 18 or older and that all sales are final.');
      return;
    }
    if (!payload.contact_handle) {
      setError('Go back and enter the username where Evie can reach you.');
      return;
    }
    setStatus('Creating the test invoice…');
    if ($('usdcCreate')) $('usdcCreate').disabled = true;
    var response = await fetch(cfg.apiUrl, {method: 'POST', headers: headers(), body: JSON.stringify(payload)});
    var data = await response.json().catch(function () { return null; });
    if (data && data.ok === true && data.status === 'paid' && !data.access_token) {
      setStatus('');
      setError('This order is already marked paid. Open the receipt from the confirmation if you still have that link.');
      syncButtons();
      return;
    }
    if (!response.ok || !data || data.ok !== true || !data.access_token) {
      setStatus('');
      setError((data && data.error) || 'The invoice was not created.');
      syncButtons();
      return;
    }
    if (Number(data.chain_id) !== 84532 || String(data.token || '').toLowerCase() !== USDC) {
      setError('The server offered a network other than Base Sepolia USDC. Nothing was sent.');
      return;
    }
    data.request_id = payload.request_id;
    remember(data);
    renderInvoice();
    setStatus('Invoice ready. Send exactly ' + data.amount_display + ' USDC. All sales are final.');
  }
  async function sendPayment() {
    setError('');
    if (!provider || !account || !invoice) {
      setError('Connect a wallet and create an invoice first.');
      return;
    }
    if (Date.parse(invoice.expires_at) <= Date.now()) {
      setError('This invoice expired. Create a new one. Do not send the old amount.');
      return;
    }
    var viem = await loadViem();
    var token = viem.getAddress(invoice.token);
    if (token.toLowerCase() !== USDC || Number(invoice.chain_id) !== 84532) {
      setError('Refusing to send. The invoice is not Base Sepolia USDC.');
      return;
    }
    await ensureChain(provider);
    var data = viem.encodeFunctionData({
      abi: [{
        type: 'function',
        name: 'transfer',
        stateMutability: 'nonpayable',
        inputs: [{name: 'to', type: 'address'}, {name: 'amount', type: 'uint256'}],
        outputs: [{type: 'bool'}]
      }],
      functionName: 'transfer',
      args: [viem.getAddress(invoice.pay_to), BigInt(invoice.amount_base)]
    });
    setStatus('Confirm the exact amount in your wallet.');
    var hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [{from: account, to: token, data: data, value: '0x0'}]
    });
    invoice.tx_hash = hash;
    remember(invoice);
    setStatus('Transaction sent. Waiting for two confirmations…');
    poll();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(poll, 4000);
  }
  async function poll() {
    if (!invoice || !invoice.tx_hash) return;
    var payload = window.EvieCheckout && window.EvieCheckout.orderPayload ? window.EvieCheckout.orderPayload() : {};
    var response;
    try {
      response = await fetch(cfg.apiUrl, {method: 'POST', headers: headers(), body: JSON.stringify({
      action: 'verify',
      invoice_id: invoice.invoice_id,
      access_token: invoice.access_token,
      tx_hash: invoice.tx_hash,
      contact_platform: payload.contact_platform,
      contact_handle: payload.contact_handle
    })});
    var data = await response.json().catch(function () { return null; });
    } catch (err) {
      if (pollTimer) clearInterval(pollTimer);
      setError('The payment server did not respond. Nothing was marked paid.');
      return;
    }
    if (data && data.status === 'late') {
      if (pollTimer) clearInterval(pollTimer);
      setError('That transfer arrived after the invoice expired. It was not granted. All sales are final, so a refund has to come from Evie’s wallet.');
      return;
    }
    if (response.status === 202 || (data && data.reason === 'low_confirmations')) {
      setStatus('Waiting for confirmations' + (data && data.confirmations ? ' (' + data.confirmations + ')' : '') + '…');
      return;
    }
    if (!response.ok || !data || data.ok !== true || data.status !== 'paid') {
      if (pollTimer) clearInterval(pollTimer);
      setError((data && (data.error || data.reason)) || 'The transfer was not accepted.');
      return;
    }
    if (pollTimer) clearInterval(pollTimer);
    data.delivery_url = '/checkout/receipt.html?invoice=' + encodeURIComponent(invoice.invoice_id) + '&token=' + encodeURIComponent(invoice.access_token);
    if (window.EvieCheckout && window.EvieCheckout.showUsdcConfirm) window.EvieCheckout.showUsdcConfirm(data);
  }
  function onEnter() {
    invoice = loadStored();
    renderInvoice();
    syncButtons();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(tick, 1000);
    if (invoice && invoice.tx_hash && invoice.access_token) poll();
  }
  document.addEventListener('change', function (event) {
    if (event.target && (event.target.id === 'usdcAdult' || event.target.id === 'usdcFinal')) syncButtons();
  });
  document.addEventListener('click', function (event) {
    var connectButton = event.target.closest && event.target.closest('[data-usdc-connect]');
    if (connectButton) {
      connect(connectButton.getAttribute('data-usdc-connect')).catch(function (err) {
        setStatus('');
        setError(err && err.message ? err.message : 'The wallet did not connect.');
      });
      return;
    }
    if (event.target && event.target.id === 'usdcCreate') {
      createInvoice().catch(function (err) {
        setStatus('');
        setError(err && err.message ? err.message : 'The invoice was not created.');
        syncButtons();
      });
    }
    if (event.target && event.target.id === 'usdcSend') {
      sendPayment().catch(function (err) {
        setStatus('');
        setError(err && err.message ? err.message : 'The wallet did not send the transfer.');
      });
    }
  });
  window.EvieUsdc = {onEnter: onEnter};
})();
