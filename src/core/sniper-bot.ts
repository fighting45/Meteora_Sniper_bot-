import { Connection, Keypair, Transaction } from "@solana/web3.js";
import { Idl } from "@coral-xyz/anchor";
import { ConfigManager } from "../utils/config";
import { WalletManager } from "../services/wallet-manager";
import { GrpcStreamService } from "../services/grpc-stream";
import { MeteoraTransactionParser } from "../services/transaction-parser";
import { MeteoraTransactionBuilder } from "../services/transaction-builder";
import { JitoBundleSender } from "../services/jito-bundle-sender";
import { TransactionSimulator } from "../services/transaction-simulator";
import { BotConfig, PoolAccounts, SnipeTarget } from "../types/config";

export class MeteoraSniper {
  private config: BotConfig;
  private connection: Connection;
  private walletManager: WalletManager;
  private grpcStream: GrpcStreamService;
  private transactionParser: MeteoraTransactionParser;
  private transactionBuilder: MeteoraTransactionBuilder;
  private jitoBundleSender: JitoBundleSender;
  private transactionSimulator: TransactionSimulator;
  private isRunning: boolean = false;
  private sniped: boolean = false;

  constructor(meteoraIdl: Idl, rpcUrl: string = "https://api.mainnet-beta.solana.com") {
    this.config = ConfigManager.getInstance().getConfig();
    this.connection = new Connection(rpcUrl, "confirmed");
    
    this.walletManager = new WalletManager(this.connection);
    this.grpcStream = new GrpcStreamService(this.config);
    this.transactionParser = new MeteoraTransactionParser(
      this.config.meteora.programId,
      meteoraIdl,
      this.config
    );
    this.transactionBuilder = new MeteoraTransactionBuilder(
      this.config.meteora.programId,
      this.config
    );
    this.jitoBundleSender = new JitoBundleSender(this.config, this.connection);
    this.transactionSimulator = new TransactionSimulator(this.connection, this.config);
  }

  public async initialize(): Promise<void> {
    console.log("🚀 Initializing Meteora Sniper Bot...");
    
    try {
      await this.walletManager.initializeWallets(this.config.wallets.privateKeys);
      
      const totalBalance = this.walletManager.getTotalBalance();
      const walletCount = this.walletManager.getWalletCount();
      
      console.log(`💰 Total balance across ${walletCount} wallets: ${totalBalance.toFixed(4)} SOL`);
      
      const requiredBalance = this.config.trading.snipeAmountSol * walletCount;
      if (totalBalance < requiredBalance) {
        throw new Error(
          `Insufficient balance. Required: ${requiredBalance} SOL, Available: ${totalBalance} SOL`
        );
      }
      
      console.log("✅ Bot initialized successfully");
    } catch (error) {
      console.error("❌ Failed to initialize bot:", error);
      throw error;
    }
  }

  public async start(): Promise<void> {
    if (this.isRunning) {
      console.log("Bot is already running");
      return;
    }

    console.log("🎯 Starting Meteora sniper bot...");
    console.log(`👀 Monitoring for pool creation transactions...`);
    
    this.isRunning = true;
    this.sniped = false;

    await this.grpcStream.startStream(this.handleTransaction.bind(this));
  }

  private async handleTransaction(data: any): Promise<void> {
    if (this.sniped) {
      return;
    }

    try {
      
      const signature = this.transactionParser.getTransactionSignature(data);
      if (!signature) {
        return;
      }

      const timestamp = new Date().toISOString();
      
      const blockTime = data?.transaction?.transaction?.meta?.blockTime;
      const blockTimeStr = blockTime ? new Date(blockTime * 1000).toISOString() : 'unknown';
      console.log(`📡 Transaction detected: ${signature} at ${timestamp} (blocktime: ${blockTimeStr})`);
      
      if (!this.transactionParser.isTargetTransaction(data)) {
        console.log("❌ Not a target transaction (pool creation or swap involving target mint)");
        return;
      }

      // Check if it's a pool creation (we only snipe on pool creation)
      if (this.transactionParser.isPoolCreationTransaction(data)) {
        console.log("🎯 Pool creation transaction detected!");
      } else if (this.transactionParser.isSwapTransaction(data)) {
        console.log("🔄 Swap transaction detected (monitoring only, not sniping)");
        return; // We detect swaps for monitoring but don't snipe on them
      }

      const poolAccounts = this.transactionParser.parsePoolCreationTransaction(data);
      if (!poolAccounts) {
        console.log("❌ Failed to parse pool accounts");
        return;
      }

      console.log("🏊 Pool accounts extracted:", poolAccounts);

      const snipeTarget: SnipeTarget = {
        poolAccounts,
        timestamp: Date.now(),
      };

      await this.executeSnipe(snipeTarget);
    } catch (error) {
      console.error("Error handling transaction:", error);
    }
  }

  private async executeSnipe(target: SnipeTarget): Promise<void> {
    if (this.sniped) {
      return;
    }

    this.sniped = true;
    console.log("🚀 EXECUTING SNIPE!");
    
    try {
      const startTime = Date.now();
      
      const eligibleWallets = this.walletManager.getWalletsWithSufficientBalance(
        this.config.trading.snipeAmountSol
      );

      if (eligibleWallets.length === 0) {
        throw new Error("No wallets with sufficient balance");
      }

      console.log(`💼 Using ${eligibleWallets.length} wallets for sniping`);

      const transactions = await this.buildTransactionsInParallel(
        eligibleWallets,
        target.poolAccounts
      );

      console.log(`📝 Built ${transactions.length} transactions`);

      // Simulate transactions if enabled
      if (this.config.simulation.enabled) {
        console.log("🧪 Simulating transactions before sending...");
        const simulationResults = await this.simulateTransactions(transactions, eligibleWallets);
        
        if (this.config.simulation.failOnSimulationError && simulationResults.some(r => !r.success)) {
          const failedCount = simulationResults.filter(r => !r.success).length;
          throw new Error(`${failedCount}/${transactions.length} transaction simulations failed`);
        }
      }

      let bundleIds: string[] = [];
      
      if (this.config.jito.singleTransactionPerBundle) {
        console.log("📦 Sending single transaction per bundle...");
        // Send each transaction in its own bundle
        for (let i = 0; i < transactions.length; i++) {
          const bundleId = await this.jitoBundleSender.sendTransactionsWithFallback(
            [transactions[i]],
            [eligibleWallets[i].keypair]
          );
          bundleIds.push(...bundleId);
        }
      } else {
        console.log("📦 Sending all transactions in one bundle...");
        const walletKeypairs = eligibleWallets.map(w => w.keypair);
        bundleIds = await this.jitoBundleSender.sendTransactionsWithFallback(
          transactions,
          walletKeypairs
        );
      }

      const executionTime = Date.now() - startTime;
      console.log(`⚡ Snipe executed in ${executionTime}ms`);
      console.log(`📨 Sent ${bundleIds.length} transactions/bundles`);

      bundleIds.forEach((id, index) => {
        if (id) {
          console.log(`  ${index + 1}: ${id}`);
        }
      });

      console.log("🎉 SNIPE COMPLETE - Stopping bot");
      this.stop();
      
    } catch (error) {
      console.error("❌ Snipe execution failed:", error);
      this.sniped = false;
    }
  }

  private async buildTransactionsInParallel(
    wallets: any[],
    poolAccounts: PoolAccounts
  ): Promise<Transaction[]> {
    const transactionPromises = wallets.map(wallet =>
      this.transactionBuilder.buildBuyTransaction(
        wallet.keypair,
        poolAccounts,
        this.config.trading.snipeAmountSol,
        wallet.solBalance * 1e9 // Convert SOL to lamports
      )
    );

    return await Promise.all(transactionPromises);
  }

  private async simulateTransactions(
    transactions: Transaction[],
    wallets: any[]
  ): Promise<any[]> {
    const simulationPromises = transactions.map((transaction, index) => {
      const wallet = wallets[index];
      return this.transactionSimulator.dryRunTransaction(
        transaction,
        wallet.keypair,
        {
          validateAccounts: this.config.simulation.validateAccounts,
          logDetails: this.config.simulation.logDetails,
        }
      );
    });

    return await Promise.all(simulationPromises);
  }

  public stop(): void {
    console.log("🛑 Stopping sniper bot...");
    this.isRunning = false;
    this.grpcStream.stopStream();
  }

  public isActive(): boolean {
    return this.isRunning;
  }

  public hasSnipped(): boolean {
    return this.sniped;
  }

  public async getWalletBalances(): Promise<void> {
    await this.walletManager.refreshBalances();
    const wallets = this.walletManager.getWallets();
    
    console.log("💰 Current wallet balances:");
    wallets.forEach((wallet, index) => {
      console.log(`  Wallet ${index + 1}: ${wallet.solBalance.toFixed(4)} SOL`);
    });
  }
}