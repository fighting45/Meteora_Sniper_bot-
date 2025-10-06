export interface BotConfig {
  grpc: {
    url: string;
    token?: string;
  };
  meteora: {
    configAccount: string;
    programId: string;
  };
  jito: {
    blockEngineUrl: string;
    tipAccount: string;
    uuid: string;
    singleTransactionPerBundle: boolean;
  };
  trading: {
    snipeAmountSol: number;
    maxSlippageBps: number;
    priorityFeeMicroLamports: number;
    usePercentageOfBalance: boolean;
    balancePercentage: number;
    targetMint: string;
  };
  wallets: {
    privateKeys: string[];
  };
  simulation: {
    enabled: boolean;
    commitment: "processed" | "confirmed" | "finalized";
    validateAccounts: boolean;
    logDetails: boolean;
    failOnSimulationError: boolean;
  };
}

export interface PoolAccounts {
  pool: string;
  lpMint: string;
  tokenMintA: string;
  tokenMintB: string;
  aVault: string;
  bVault: string;
  aTokenVault: string;
  bTokenVault: string;
  aVaultLp: string;
  bVaultLp: string;
  aVaultLpMint: string;
  bVaultLpMint: string;
  protocolTokenFee: string;
}

export interface WalletInfo {
  keypair: any;
  publicKey: string;
  solBalance: number;
}

export interface SnipeTarget {
  poolAccounts: PoolAccounts;
  timestamp: number;
}