import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runBattery, CASES } from '../../scripts/mcp-battery.mjs';
import { makeEnv, rpc } from './helpers.js';

// The other tests pin figures the app's own code produced. This one compares
// the tools' answers with the FAIR formulas written out separately in
// scripts/mcp-battery.mjs, which imports none of the app's math. A mistake
// shared by the app and its pinned numbers would show up here.
describe('the calculation tools agree with independent math', () => {
  it('passes every check of the battery, through the Worker\'s own /mcp handler', async () => {
    const env = makeEnv();
    const post = async (body) => {
      const response = await rpc(env, body);
      return { status: response.status, text: await response.text() };
    };
    const results = await runBattery(post);
    expect(results.length).toBeGreaterThan(70);
    expect(results.filter((r) => !r.pass).map((r) => `${r.group}: ${r.name} (${r.detail})`)).toEqual([]);
  }, 120_000);

  // docs/MCP-GUIDE.md prints the three cases for users to try. Each model
  // there must be the one the battery checks, with the answer it gets.
  it('the guide shows the same three models and the answers they give', async () => {
    const guide = readFileSync('docs/MCP-GUIDE.md', 'utf8');
    const models = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
    const env = makeEnv();
    for (const { name, fair } of CASES) {
      expect(models, name).toContainEqual(fair);
      const response = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'compute_ale', arguments: { fair } } });
      const { ale } = JSON.parse((await response.json()).result.content[0].text);
      expect(guide, name).toContain(`ALE \\$${Math.round(ale).toLocaleString('en-US')}`);
    }
  });

  // The battery talks to the live endpoint over the network, where a request
  // can be dropped or rate-limited. One blip must not fail the run.
  it('retries a transient transport failure and still passes', async () => {
    const env = makeEnv();
    let blips = 0;
    const post = async (body) => {
      if (blips === 0) { blips++; return { status: 503, text: 'edge blip' }; }
      const response = await rpc(env, body);
      return { status: response.status, text: await response.text() };
    };
    const results = await runBattery(post, { retryDelayMs: 0 });
    expect(results.filter((r) => !r.pass).map((r) => `${r.group}: ${r.name} (${r.detail})`)).toEqual([]);
  }, 120_000);

  // A failure that outlasts the retries must be reported as a failed check,
  // with the tool named, rather than crashing the run on an undefined value.
  it('reports a persistent failure as a failed check, not a crash', async () => {
    const env = makeEnv();
    const parse = (b) => (typeof b === 'string' ? JSON.parse(b) : b);
    const post = async (body) => {
      const message = parse(body);
      if (message && message.method === 'tools/call' && message.params && message.params.name === 'compute_ale') {
        return { status: 500, text: 'compute_ale is down' };
      }
      const response = await rpc(env, body);
      return { status: response.status, text: await response.text() };
    };
    const results = await runBattery(post, { retryDelayMs: 0 });
    const failed = results.filter((r) => !r.pass);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.some((r) => r.detail.includes('compute_ale'))).toBe(true);
  }, 120_000);
});
