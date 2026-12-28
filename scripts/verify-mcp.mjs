#!/usr/bin/env node
// Checks a running copy of the calculation tools against independent math.
//
//   npm run verify:mcp                         the live site
//   npm run verify:mcp -- http://127.0.0.1:8787/mcp    a local `npm run cf:dev`
//
// About 60 requests. Against the live site they are spaced out, because the
// endpoint allows 120 a minute per address; run it once, not in a loop.
import { runBattery } from './mcp-battery.mjs';

const endpoint = process.argv[2] || 'https://qcr-workbench.org/mcp';
const local = /\/\/(127\.0\.0\.1|localhost)[:/]/.test(endpoint);

const post = async (body) => {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
};

console.log(`Checking ${endpoint}`);
const results = await runBattery(post, { delayMs: local ? 0 : 700 });

let group = '';
for (const r of results) {
  if (r.group !== group) { group = r.group; console.log(`\n[${group}]`); }
  console.log(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `   -> ${r.detail}` : ''}`);
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} checks`);
process.exitCode = failed ? 1 : 0;
