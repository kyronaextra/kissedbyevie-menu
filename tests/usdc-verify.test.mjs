import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {globalThis: {}};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'usdc-config.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'usdc-verify.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'usdc-qr.js'), 'utf8'), sandbox);

const cfg = sandbox.EVIE_USDC;
const v = sandbox.EVIE_USDC_VERIFY;
const MERCHANT = '0xdb0857d91307703CCA312FaE7712e3C9dfe79E82';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const TOPIC = v.TRANSFER_TOPIC;

function padAddress(addr) {
  return '0x' + addr.slice(2).toLowerCase().padStart(64, '0');
}
function word(units) {
  return '0x' + units.toString(16).padStart(64, '0');
}
function transferLog(opts) {
  return {
    address: opts.token || USDC,
    topics: [
      TOPIC,
      padAddress(opts.from || '0x1111111111111111111111111111111111111111'),
      padAddress(opts.to || MERCHANT)
    ],
    data: word(opts.amount),
    transactionHash: opts.hash || '0xabc123'
  };
}

test('config defaults to Base mainnet and the hardcoded merchant', () => {
  assert.equal(cfg.useSepolia, false);
  assert.equal(cfg.merchant, MERCHANT);
  assert.equal(cfg.decimals, 6);
  assert.equal(cfg.requiredConfirmations, 3);
  const net = cfg.activeNetwork();
  assert.equal(net.chainId, 8453);
  assert.equal(net.usdc, USDC);
  assert.equal(net.rpc, 'https://mainnet.base.org');
  assert.equal(net.explorer, 'https://basescan.org');
  assert.equal(cfg.networks.sepolia.chainId, 84532);
  assert.equal(cfg.networks.sepolia.usdc, SEPOLIA_USDC);
  assert.equal(cfg.telegram, 'https://t.me/eviesquirts');
});

test('Sepolia is selected only when the dev flag is on', () => {
  cfg.useSepolia = true;
  try {
    assert.equal(cfg.activeNetwork().chainId, 84532);
    assert.equal(cfg.activeNetwork().usdc, SEPOLIA_USDC);
  } finally {
    cfg.useSepolia = false;
  }
  assert.equal(cfg.activeNetwork().chainId, 8453);
});

test('checkout dollars become 6-decimal USDC units, not 18', () => {
  assert.equal(v.usdToUsdcUnits(10), 10000000n);
  assert.equal(v.usdToUsdcUnits(10.5), 10500000n);
  assert.equal(v.usdToUsdcUnits('10.00'), 10000000n);
  assert.equal(v.formatUsdc(10000000n), '10.00');
  assert.equal(v.formatUsdc(10500000n), '10.50');
  assert.equal(v.usdToUsdcUnits(10) !== 10000000000000000000n, true);
  assert.equal(v.usdToUsdcUnits(0), 0n);
});

test('expected payment ignores any merchant other than config', () => {
  const expected = v.expectedForTotal(10);
  assert.equal(expected.merchant, MERCHANT);
  assert.equal(expected.token, USDC);
  assert.equal(expected.minAmount, 10000000n);
  assert.equal(expected.chainId, 8453);
  assert.equal(v.paymentUri(expected.network, expected.minAmount).includes(MERCHANT), true);
  assert.equal(v.paymentUri(expected.network, expected.minAmount).includes('8453'), true);
  assert.equal(v.paymentUri(expected.network, expected.minAmount).includes(USDC), true);
});

test('exact USDC transfer to the merchant is accepted', () => {
  const expected = v.expectedForTotal(10);
  const judged = v.judgeLog(transferLog({amount: 10000000n}), expected);
  assert.equal(judged.ok, true);
  assert.equal(judged.reason, 'ok');
  assert.equal(judged.amount, 10000000n);
});

test('overpay is accepted', () => {
  const expected = v.expectedForTotal(10);
  const judged = v.judgeLog(transferLog({amount: 10000001n}), expected);
  assert.equal(judged.ok, true);
});

test('short amount is rejected', () => {
  const expected = v.expectedForTotal(10);
  const judged = v.judgeLog(transferLog({amount: 9999999n}), expected);
  assert.equal(judged.ok, false);
  assert.equal(judged.reason, 'amount-short');
});

test('wrong recipient is rejected', () => {
  const expected = v.expectedForTotal(10);
  const judged = v.judgeLog(transferLog({
    amount: 10000000n,
    to: '0x2222222222222222222222222222222222222222'
  }), expected);
  assert.equal(judged.ok, false);
  assert.equal(judged.reason, 'wrong-recipient');
});

test('wrong token is rejected even if the topic says transfer', () => {
  const expected = v.expectedForTotal(10);
  const judged = v.judgeLog(transferLog({
    amount: 10000000n,
    token: SEPOLIA_USDC
  }), expected);
  assert.equal(judged.ok, false);
  assert.equal(judged.reason, 'wrong-token');
});

test('non-transfer logs are rejected', () => {
  const expected = v.expectedForTotal(10);
  const log = transferLog({amount: 10000000n});
  log.topics[0] = '0x' + 'ab'.repeat(32);
  assert.equal(v.judgeLog(log, expected).reason, 'not-transfer');
});

test('a zero checkout total cannot be marked paid', () => {
  const expected = v.expectedForTotal(0);
  assert.equal(v.judgeLog(transferLog({amount: 1n}), expected).reason, 'no-price');
});

test('receipt success is required and one full log is enough', () => {
  const expected = v.expectedForTotal(55);
  const receipt = {
    status: '0x1',
    transactionHash: '0xdead',
    logs: [
      transferLog({amount: 1000n, hash: '0xdead'}),
      transferLog({amount: 55000000n, hash: '0xdead'})
    ]
  };
  const ok = v.verifyReceipt(receipt, expected);
  assert.equal(ok.ok, true);
  assert.equal(ok.amount, 55000000n);
  receipt.status = '0x0';
  assert.equal(v.verifyReceipt(receipt, expected).reason, 'failed-tx');
});

test('partial transfers are not added together', () => {
  const expected = v.expectedForTotal(10);
  const match = v.firstMatch([
    transferLog({amount: 5000000n}),
    transferLog({amount: 5000000n})
  ], expected);
  assert.equal(match.ok, false);
});

test('ERC-20 transfer calldata pays the merchant the 6-decimal amount', () => {
  const data = v.encodeTransfer(MERCHANT, 10000000n);
  assert.equal(data.slice(0, 10), '0xa9059cbb');
  assert.equal(data.slice(10, 74), MERCHANT.slice(2).toLowerCase().padStart(64, '0'));
  assert.equal(data.slice(74), (10000000n).toString(16).padStart(64, '0'));
});

test('QR matches a known encoder for the payment URI', () => {
  const uri = v.paymentUri(cfg.activeNetwork(), 10000000n);
  const ours = sandbox.EVIE_USDC_QR.modulesFor(uri).modules;
  const raw = execFileSync('python3', ['-c', `
import json, segno
q = segno.make_qr(${JSON.stringify(uri)}, error='M', boost_error=False)
print(json.dumps([[int(c) for c in row] for row in q.matrix]))
`]).toString();
  const expected = JSON.parse(raw);
  const plain = ours.map((row) => Array.from(row, (cell) => Number(cell)));
  assert.equal(plain.length, expected.length);
  assert.equal(JSON.stringify(plain), JSON.stringify(expected));
});

function paidReceipt(amount, block) {
  return {
    status: '0x1',
    blockNumber: block,
    transactionHash: '0xdead',
    logs: [transferLog({amount: amount, hash: '0xdead'})]
  };
}

test('exact amount is accepted once Base has 3 confirmations', () => {
  const expected = v.expectedForTotal(10);
  const result = v.verifyPayment({
    receipt: paidReceipt(10000000n, 100),
    expected: expected,
    chainId: 8453,
    latestBlock: 102,
    requiredConfirmations: 3
  });
  assert.equal(result.ok, true);
  assert.equal(result.amount, 10000000n);
  assert.equal(result.confirmations, 3);
});

test('fewer than the required confirmations stays confirming', () => {
  const expected = v.expectedForTotal(10);
  const result = v.verifyPayment({
    receipt: paidReceipt(10000000n, '0x64'),
    expected: expected,
    chainId: 8453,
    latestBlock: '0x65',
    requiredConfirmations: 3
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'confirming');
  assert.equal(result.confirmations, 2);
  assert.equal(result.required, 3);
});

test('wrong chain is rejected', () => {
  const expected = v.expectedForTotal(10);
  const result = v.verifyPayment({
    receipt: paidReceipt(10000000n, 100),
    expected: expected,
    chainId: 84532,
    latestBlock: 110,
    requiredConfirmations: 3
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'wrong-chain');
});

test('deluxe vault prices are unchanged: menu sale 55, checkout sku 75', () => {
  const menu = fs.readFileSync(path.join(root, 'menu-catalog.js'), 'utf8');
  const checkout = fs.readFileSync(path.join(root, 'checkout-catalog.js'), 'utf8');
  assert.match(menu, /name:'Deluxe Dropbox \(900\+ vault\)',price:75,salePrice:55,wasPrice:75/);
  assert.match(menu, /Today only: \$55 \(was \$75\)/);
  assert.match(checkout, /id: 'deluxe', name: 'Deluxe Dropbox \(900\+ vault\)', price: 75/);
  assert.match(checkout, /id: 'deluxe55', name: 'Deluxe Dropbox Today Promo', price: 55/);
});
