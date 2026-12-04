/* Storefront USDC checkout. The merchant address is hardcoded. Never take it from the page, the URL, or a form. */
(function (root) {
  'use strict';
  var MERCHANT = '0xdb0857d91307703CCA312FaE7712e3C9dfe79E82';
  var NETWORKS = {
    sepolia: {
      id: 'sepolia',
      chainId: 84532,
      chainIdHex: '0x14a34',
      name: 'Base Sepolia',
      quietName: 'Base network',
      usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      rpc: 'https://sepolia.base.org',
      explorer: 'https://sepolia.basescan.org',
      nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 }
    },
    mainnet: {
      id: 'mainnet',
      chainId: 8453,
      chainIdHex: '0x2105',
      name: 'Base',
      quietName: 'Base network',
      usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      rpc: 'https://mainnet.base.org',
      explorer: 'https://basescan.org',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }
    }
  };

  function activeNetwork() {
    return root.EVIE_USDC.useMainnet ? NETWORKS.mainnet : NETWORKS.sepolia;
  }

  root.EVIE_USDC = {
    merchant: MERCHANT,
    /* Off until Evie deliberately turns on real Base USDC. See docs/USDC-CHECKOUT.md. */
    useMainnet: false,
    decimals: 6,
    networks: NETWORKS,
    telegram: 'https://t.me/eviesquirts',
    waitMs: 20 * 60 * 1000,
    activeNetwork: activeNetwork
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
