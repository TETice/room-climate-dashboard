// 冒烟测试：临时目录起真服务，检查接口与上报清种子。
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = 3199;
const env = { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), 'climate-')) };
const srv = spawn('node', ['server/index.mjs'], { env, stdio: 'pipe' });
const wait = ms => new Promise(r => setTimeout(r, ms));
try {
  await wait(600);
  const base = `http://localhost:${port}`;
  const dash = await (await fetch(base + '/api/dashboard')).json();
  if (!dash.seeded || !dash.latest) throw new Error('seed dashboard missing');
  const post = await fetch(base + '/api/readings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ humidity: 55, temperature: 18, on: true, mode: 0, targetHumidity: 50 }),
  });
  if (post.status !== 201) throw new Error('report failed ' + post.status);
  const after = await (await fetch(base + '/api/dashboard')).json();
  if (after.seeded) throw new Error('seed not cleared by first real report');
  if (after.latest.humidity !== 55) throw new Error('latest mismatch');
  if (!after.efficiency || !after.totalEnergy || !after.recommendations.length) throw new Error('computed blocks missing');
  const html = await (await fetch(base + '/')).text();
  if (!html.includes('房间温湿度看板')) throw new Error('index missing');
  console.log('smoke ok');
} finally {
  srv.kill();
}
