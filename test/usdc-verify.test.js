const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../usdc-config.js');
const verify = require('../usdc-verify.js');
const qrcode = require('../vendor/qrcode.js');

const MERCHANT = '0xdb0857d91307703CCA312FaE7712e3C9dfe79E82';
const SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SENDER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const PRICE = 55_000_000n;

function topicAddress(address) {
  return '0x' + address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

function transferLog(options) {
  const token = options.token || SEPOLIA_USDC;
  const from = options.from || SENDER;
  const to = options.to || MERCHANT;
  const value = options.value == null ? PRICE : options.value;
  return {
    address: token,
    topics: [
      verify.TRANSFER_TOPIC,
      topicAddress(from),
      topicAddress(to)
    ],
    data: '0x' + BigInt(value).toString(16).padStart(64, '0'),
    transactionHash: options.transactionHash || '0x' + 'ab'.repeat(32),
    removed: options.removed === true
  };
}

function receipt(logs, status) {
  return {status: status == null ? '0x1' : status, logs: logs};
}

test('checkout config stays on Base Sepolia and keeps the merchant hardcoded', () => {
  assert.equal(config.merchant, MERCHANT);
  assert.equal(config.decimals, 6);
  assert.equal(config.networks.base.enabled, false);
  assert.equal(config.networks.base.chainId, 8453);
  assert.equal(config.networks.base.usdc, MAINNET_USDC);
  assert.equal(config.networks.base.testnet, false);
  const active = config.activeNetwork();
  assert.equal(active.chainId, 84532);
  assert.equal(active.usdc, SEPOLIA_USDC);
  assert.equal(active.testnet, true);
  assert.equal(active.enabled, true);
  assert.equal(config.telegramUrl, 'https://t.me/eviesquirts');
  assert.ok(active.rpcUrls.length > 0);
  assert.equal(active.rpcUrls.some((url) => /api[_-]?key|secret|token=/i.test(url)), false);
});

test('mainnet is selected only when its config flag is on', () => {
  const networks = {
    baseSepolia: config.networks.baseSepolia,
    base: Object.assign({}, config.networks.base, {enabled: false})
  };
  assert.equal(config.selectNetwork(networks).chainId, 84532);
  networks.base = Object.assign({}, config.networks.base, {enabled: true});
  assert.equal(config.selectNetwork(networks).chainId, 8453);
  assert.equal(config.selectNetwork(networks).usdc, MAINNET_USDC);
});

test('USDC amounts use 6 decimals', () => {
  assert.equal(verify.usdToBaseUnits(55), 55_000_000n);
  assert.equal(verify.usdToBaseUnits('55.00'), 55_000_000n);
  assert.equal(verify.usdToBaseUnits(1), 1_000_000n);
  assert.equal(verify.usdToBaseUnits(0.01), 10_000n);
  assert.equal(verify.usdToBaseUnits(10.1), 10_100_000n);
  assert.equal(verify.usdToBaseUnits(0), null);
  assert.equal(verify.usdToBaseUnits(-5), null);
  assert.notEqual(verify.usdToBaseUnits(1), 10n ** 18n);
  assert.equal(verify.formatUsdc(55_000_000n), '55.00');
  assert.equal(verify.formatUsdc(10_100_000n), '10.10');
  assert.equal(verify.formatUsdc(10_000n), '0.01');
});

test('transfer calldata pays the merchant in base units', () => {
  const data = verify.encodeUsdcTransfer(MERCHANT, PRICE);
  assert.equal(data.slice(0, 10), '0xa9059cbb');
  assert.equal(data.length, 138);
  assert.equal(data.slice(10, 74), MERCHANT.toLowerCase().slice(2).padStart(64, '0'));
  assert.equal(data.slice(74), PRICE.toString(16).padStart(64, '0'));
  assert.equal(verify.encodeUsdcTransfer('not-an-address', PRICE), null);
});

test('a confirmed transfer to the merchant for at least the price passes', () => {
  const hash = '0x' + 'cd'.repeat(32);
  const result = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({transactionHash: hash})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE,
    expectedTxHash: hash
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'confirmed');
  assert.equal(result.amount, PRICE);
  assert.equal(result.recipient, MERCHANT.toLowerCase());
  assert.equal(result.token, SEPOLIA_USDC.toLowerCase());
});

test('overpayment and split transfers to the merchant count', () => {
  const over = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({value: PRICE + 1n})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(over.ok, true);
  const split = verify.verifyUsdcPayment({
    logs: [
      transferLog({value: 20_000_000n}),
      transferLog({value: 35_000_000n})
    ],
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(split.ok, true);
  assert.equal(split.amount, PRICE);
});

test('the recipient must be the merchant and the token must be the configured USDC', () => {
  const wrongRecipient = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({to: OTHER, value: PRICE * 10n})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(wrongRecipient.ok, false);
  assert.equal(wrongRecipient.reason, 'no_matching_transfer');

  const merchantAsSender = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({from: MERCHANT, to: OTHER, value: PRICE})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(merchantAsSender.ok, false);

  const wrongToken = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({token: MAINNET_USDC, value: PRICE})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(wrongToken.ok, false);
  assert.equal(wrongToken.reason, 'no_matching_transfer');
});

test('a short payment or a failed receipt does not confirm', () => {
  const short = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({value: PRICE - 1n})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(short.ok, false);
  assert.equal(short.reason, 'amount_too_low');
  assert.equal(short.amount, PRICE - 1n);

  const failed = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({value: PRICE})], '0x0'),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'transaction_failed');
});

test('removed logs, other transactions, and a zero price are ignored', () => {
  const removed = verify.verifyUsdcPayment({
    logs: [transferLog({removed: true})],
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE
  });
  assert.equal(removed.ok, false);

  const otherTx = verify.verifyUsdcPayment({
    logs: [transferLog({transactionHash: '0x' + '11'.repeat(32)})],
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: PRICE,
    expectedTxHash: '0x' + '22'.repeat(32)
  });
  assert.equal(otherTx.ok, false);

  const free = verify.verifyUsdcPayment({
    receipt: receipt([transferLog({value: 1n})]),
    merchant: MERCHANT,
    token: SEPOLIA_USDC,
    minAmount: 0n
  });
  assert.equal(free.ok, false);
  assert.equal(free.reason, 'invalid_amount');
});

test('transaction hashes can be read from a Basescan link', () => {
  const hash = '0x' + 'ab'.repeat(32);
  assert.equal(verify.parseTxHash(hash), hash);
  assert.equal(verify.parseTxHash('https://sepolia.basescan.org/tx/' + hash), hash);
  assert.equal(verify.parseTxHash('0xabc'), '');
  assert.equal(verify.parseTxHash(''), '');
});

test('the payment page uses the configured merchant and not the page URL', () => {
  const source = fs.readFileSync(path.join(__dirname, '../usdc-checkout.js'), 'utf8');
  assert.match(source, /var MERCHANT = config\.merchant/);
  assert.equal(/location\.(search|hash)/.test(source), false);
  assert.equal(/URLSearchParams/.test(source), false);
  assert.match(source, /merchant: MERCHANT/);
  assert.match(source, /to: current\.usdc/);
});

test('the QR library can encode a USDC payment URI', () => {
  const units = verify.usdToBaseUnits(55);
  const uri = 'ethereum:' + config.networks.baseSepolia.usdc + '@84532/transfer?address=' + config.merchant + '&uint256=' + units.toString();
  const qr = qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  assert.ok(qr.getModuleCount() >= 21);
  assert.equal(typeof qr.isDark(0, 0), 'boolean');
});
