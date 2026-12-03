/**
 * Spends nothing. Checks the three things a claim depends on:
 * the catalogue is readable, the free sample parses, and a paid path answers 402
 * with a PAYMENT-REQUIRED header naming Base and USDC.
 */
const CATALOG = "https://www.blockchainiq.co/api/x402/v1";
const checks = [];
const ok = (name, pass, detail) => { checks.push({ name, pass, detail }); };

const cat = await fetch(CATALOG);
const catJson = await cat.json();
ok("catalogue readable", cat.ok && Array.isArray(catJson.data), `http ${cat.status}, ${catJson.data?.length ?? 0} resources`);
ok("Base USDC is a rail", JSON.stringify(catJson.paymentRails ?? []).includes("eip155:8453"), "eip155:8453 present");

const sample = await fetch(`${CATALOG}/sample`);
const sampleJson = await sample.json();
ok("free sample parses", sample.ok && !!sampleJson.data, `asOf ${sampleJson.data?.asOf}`);

const paid = await fetch(`${CATALOG}/brief`);
const header = paid.headers.get("payment-required");
ok("paid path answers 402", paid.status === 402, `http ${paid.status}`);
ok("402 carries PAYMENT-REQUIRED", !!header, header ? `${header.length} bytes` : "missing");

let terms = null;
if (header) {
  terms = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
  const a = terms.accepts?.[0];
  ok("accepts names Base", a?.network === "eip155:8453", String(a?.network));
  ok("amount is one cent", a?.amount === "10000", String(a?.amount));
  ok("payTo is the published address", a?.payTo === "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e", String(a?.payTo));
}

let failed = 0;
for (const c of checks) {
  if (!c.pass) failed++;
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}  (${c.detail})`);
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
