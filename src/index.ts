import "dotenv/config";
import { MeteoraSniper } from "./core/sniper-bot";
import { Idl } from "@coral-xyz/anchor";
import { METEORA_IDL } from "./meteora-idl";

async function main() {
  console.log("🌟 Meteora Sniper Bot Starting...");
  console.log("=======================================");

  try {
    const bot = new MeteoraSniper(METEORA_IDL as Idl);
    
    await bot.initialize();
    
    console.log("\n📊 Pre-snipe wallet balances:");
    await bot.getWalletBalances();
    
    process.on("SIGINT", () => {
      console.log("\n🛑 Received interrupt signal, shutting down gracefully...");
      bot.stop();
      process.exit(0);
    });

    process.on("SIGTERM", () => {
      console.log("\n🛑 Received terminate signal, shutting down gracefully...");
      bot.stop();
      process.exit(0);
    });

    await bot.start();
    
  } catch (error) {
    console.error("❌ Fatal error:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Unhandled error:", error);
    process.exit(1);
  });
}

export { MeteoraSniper };