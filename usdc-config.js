// Non-custodial USDC checkout settings.
// The merchant address is fixed here. Do not read it from the page URL,
// a form field, or any other buyer-controlled value.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.USDC_CHECKOUT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var MERCHANT = '0xdb0857d91307703CCA312FaE7712e3C9dfe79E82';

  // Base mainnet stays off until this flag is changed to true.
  // Leaving it false keeps checkout on Base Sepolia testnet.
  var BASE_MAINNET_ENABLED = false;

  var networks = {
    baseSepolia: {
      id: 'base-sepolia',
      name: 'Base Sepolia',
      chainId: 84532,
      testnet: true,
      enabled: true,
      usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      decimals: 6,
      rpcUrls: [
        'https://sepolia.base.org',
        'https://base-sepolia-rpc.publicnode.com'
      ],
      explorerTxBase: 'https://sepolia.basescan.org/tx/',
      explorerBase: 'https://sepolia.basescan.org',
      nativeCurrency: {name: 'Sepolia Ether', symbol: 'ETH', decimals: 18}
    },
    base: {
      id: 'base',
      name: 'Base',
      chainId: 8453,
      testnet: false,
      enabled: BASE_MAINNET_ENABLED,
      usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      decimals: 6,
      rpcUrls: [
        'https://mainnet.base.org',
        'https://base-rpc.publicnode.com'
      ],
      explorerTxBase: 'https://basescan.org/tx/',
      explorerBase: 'https://basescan.org',
      nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18}
    }
  };

  function selectNetwork(choices) {
    var mainnet = choices && choices.base;
    if (mainnet && mainnet.enabled === true) return mainnet;
    return choices.baseSepolia;
  }

  return {
    merchant: MERCHANT,
    decimals: 6,
    telegramUrl: 'https://t.me/eviesquirts',
    telegramHandle: 'eviesquirts',
    networks: networks,
    selectNetwork: selectNetwork,
    activeNetwork: function () {
      return selectNetwork(networks);
    }
  };
});
