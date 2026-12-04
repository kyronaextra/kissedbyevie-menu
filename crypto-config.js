// Public Base Sepolia settings. No payout address and no secret keys.
// PAYOUT_ADDRESS stays in the Supabase Edge Function environment.
window.EVIE_USDC = {
  apiUrl: 'https://cmjhecwwjoeqpcownkol.supabase.co/functions/v1/evie-usdc-checkout',
  chainId: 84532,
  chainIdHex: '0x14a34',
  chainName: 'Base Sepolia',
  rpcUrl: 'https://sepolia.base.org',
  explorerTx: 'https://sepolia.basescan.org/tx/',
  usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  decimals: 6,
  // Optional. Create one at https://cloud.walletconnect.com and paste the project id here.
  walletConnectProjectId: '',
  testnet: true
};
