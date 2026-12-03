/**
 * One command: ask for the key, check the wallet, pay for one call, print the proof.
 *
 *   node pay.mjs
 *
 * The key is typed into a hidden prompt, kept in memory only for the run, and never
 * written to disk. Nothing about the key is printed. Use a dedicated Base wallet
 * holding only a few dollars: it signs payments by itself.
 */
import { createPublicClient, http, formatUnits } from "viem";
import { base } from "viem/chains";
import { createPaidFetch, paidCall, BOUNTY_RESOURCES, formatProof } from "./dist/x402.js";

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ERC20_ABI = [
  { name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
];

/**
 * Ask for one line with the echo turned off, so the key never appears on screen.
 *
 * readline's own question() echoes what is typed, which is exactly what must not
 * happen here, so the terminal is put in raw mode and read one character at a time.
 */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      // Piped input cannot be hidden; read one line and say so plainly.
      let buf = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => {
        buf += chunk;
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          stdin.pause();
          resolve(buf.slice(0, nl).trim());
        }
      });
      return;
    }

    process.stdout.write(question);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let buf = "";
    const finish = (fn) => {
      stdin.setRawMode(wasRaw);
      stdin.pause();
      stdin.removeListener("data", onData);
      process.stdout.write("\n");
      fn();
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") return finish(() => reject(new Error("cancelled")));
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish(() => resolve(buf.trim()));
        if (ch === "\u007f" || ch === "\b") {
          buf = buf.slice(0, -1);
          continue;
        }
        buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

const RESOURCE = process.argv[2] ?? "brief";
if (!(RESOURCE in BOUNTY_RESOURCES)) {
  console.error(`Unknown resource "${RESOURCE}". Use: ${Object.keys(BOUNTY_RESOURCES).join(" or ")}`);
  process.exit(2);
}

const key = await askHidden("Paste the private key (it will not show): ");
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("\nThat is not a 0x-prefixed 32-byte key. Nothing was sent.");
  process.exit(2);
}

const { payFetch, account } = createPaidFetch({
  privateKey: key,
  maxAmountPerPayment: Number(process.env.BLOCKCHAINIQ_MAX_USDC_PER_CALL ?? 0.10),
});

console.log(`\nwallet:  ${account.address}`);

const client = createPublicClient({ chain: base, transport: http("https://mainnet.base.org") });
try {
  const [bal, eth] = await Promise.all([
    client.readContract({ address: USDC_BASE, abi: ERC20_ABI, functionName: "balanceOf", args: [account.address] }),
    client.getBalance({ address: account.address }),
  ]);
  console.log(`USDC:    ${formatUnits(bal, 6)} on Base`);
  console.log(`ETH:     ${formatUnits(eth, 18)} (not needed: the facilitator pays the gas)`);
  if (bal < 10_000n) {
    console.error(
      `\nNot enough USDC. The brief costs $0.01 (10000 base units) and this wallet holds ${bal}.` +
        "\nNothing was sent."
    );
    process.exit(1);
  }
} catch (e) {
  console.log(`balance check failed (${e instanceof Error ? e.message : e}); continuing anyway`);
}

const spec = BOUNTY_RESOURCES[RESOURCE];
console.log(`\npaying ${spec.price} for "${RESOURCE}" (${spec.path})...\n`);

try {
  const query = RESOURCE === "event-risk" ? { days: 7 } : {};
  const result = await paidCall(payFetch, spec.path, query);

  console.log(`status:  ${result.status}`);
  console.log(`proof:   ${formatProof(result.proof)}`);

  if (result.proof?.transaction) {
    console.log("\n================ TRANSACTION HASH ================");
    console.log(result.proof.transaction);
    console.log("=================================================");
    console.log(`explorer: https://basescan.org/tx/${result.proof.transaction}`);
    console.log("\nSend this hash, the wallet address, and your Base payout address.");
  } else {
    console.log("\nNo proof header came back, so there is no hash to claim with.");
    console.log("Do not send a claim yet.");
  }

  console.log("\ndata:");
  console.log(JSON.stringify(result.data, null, 2).slice(0, 1500));
} catch (error) {
  console.error(`\nThe call did not go through: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
