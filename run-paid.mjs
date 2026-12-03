/**
 * One paid call, from the command line. Prints the data and the proof of settlement.
 *
 * Usage:
 *   export BLOCKCHAINIQ_PRIVATE_KEY=0x...   # a dedicated Base wallet with a few dollars
 *   node run-paid.mjs brief
 *   node run-paid.mjs event-risk
 *
 * The key is read from the environment and never written anywhere. Keep the wallet small:
 * it signs payments on its own.
 */
import { createPaidFetch, paidCall, BOUNTY_RESOURCES, formatProof } from "./dist/x402.js";

const resource = process.argv[2] ?? "brief";
if (!(resource in BOUNTY_RESOURCES)) {
  console.error(`Unknown resource "${resource}". Use: ${Object.keys(BOUNTY_RESOURCES).join(", ")}`);
  process.exit(2);
}

const privateKey = process.env.BLOCKCHAINIQ_PRIVATE_KEY;
if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
  console.error(
    "Set BLOCKCHAINIQ_PRIVATE_KEY to a 0x-prefixed 32-byte private key.\n" +
      "Use a dedicated Base wallet holding only a few dollars."
  );
  process.exit(2);
}

const spec = BOUNTY_RESOURCES[resource];
console.log(`Paying ${spec.price} for "${resource}" (${spec.path}) on Base mainnet...\n`);

const { payFetch, account } = createPaidFetch({
  privateKey,
  maxAmountPerPayment: Number(process.env.BLOCKCHAINIQ_MAX_USDC_PER_CALL ?? 0.10),
});

console.log(`payer: ${account.address}`);

try {
  const query = resource === "event-risk" ? { days: 7 } : {};
  const result = await paidCall(payFetch, spec.path, query);

  console.log(`\nstatus: ${result.status}`);
  console.log(`proof : ${formatProof(result.proof)}`);
  if (result.proof?.transaction) {
    console.log(`\nTRANSACTION HASH (quote this in the claim):`);
    console.log(result.proof.transaction);
    console.log(`\nexplorer: https://basescan.org/tx/${result.proof.transaction}`);
  } else {
    console.log("\nNo proof header came back. Do not claim yet: without a transaction hash");
    console.log("there is nothing for them to match against their purchase log.");
  }

  console.log(`\ndata:`);
  console.log(JSON.stringify(result.data, null, 2).slice(0, 2000));
} catch (error) {
  console.error(`\nThe call did not go through: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
