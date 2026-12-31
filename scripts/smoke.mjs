// 冒烟测试：临时目录起真服务，检查接口与上报清种子。
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const port = 3199;
const env = { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), 'climate-')), AIR_CONDITIONER_POWER_W: '1000', DEHUMIDIFIER_POWER_W: '200', ELECTRICITY_PRICE_CNY: '1.5', REPORT_TOKEN: '', BACKFILL_START: '' };
const srv = spawn('node', ['server/index.mjs'], { env, stdio: 'pipe' });
const wait = ms => new Promise(r => setTimeout(r, ms));
try {
  await wait(600);
  const base = `http://localhost:${port}`;
  const dash = await (await fetch(base + '/api/dashboard')).json();
  if (!dash.seeded || !dash.latest) throw new Error('seed dashboard missing');
  assert.equal(dash.householdEnergy.daily.length, 7);
  assert(dash.householdEnergy.devices.every(device => device.kwh > 0));
  const post = await fetch(base + '/api/readings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ humidity: 55, temperature: 18, on: false, mode: 0, targetHumidity: 50 }),
  });
  if (post.status !== 201) throw new Error('report failed ' + post.status);
  const after = await (await fetch(base + '/api/dashboard')).json();
  if (after.seeded) throw new Error('seed not cleared by first real report');
  if (after.latest.humidity !== 55) throw new Error('latest mismatch');
  if (!after.efficiency || !after.totalEnergy || !after.recommendations.length) throw new Error('computed blocks missing');
  assert.equal(after.householdEnergy.devices[0].kwh, null, '空调未接入不能显示为零');
  const hour = 3600e3, day = 24 * hour;
  const today = Math.floor((Date.now() + 8 * hour) / day) * day - 8 * hour;
  const midnight = today - day;
  /**
   * 上报跨日和缺测测试记录，并验证接口成功保存。
   * @param {string} source 设备来源
   * @param {number} offset 相对测试午夜的小时偏移
   * @param {boolean|null} on 开关状态，null 表示采集失败
   */
  async function report(source, offset, on) {
    const response = await fetch(base + '/api/readings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source, ts: new Date(midnight + offset * hour).toISOString(), on }),
    });
    assert.equal(response.status, 201);
  }
  // 乱序写入以覆盖排序；空调跨日开机 1 小时，缺测后再开半小时。
  for (const [offset, on] of [[1, true], [-0.5, true], [0.5, false], [0.75, null], [1.5, false], [3.5, null]]) {
    await report('air-conditioner', offset, on);
  }
  for (const [offset, on] of [[-0.5, true], [0, false], [0.5, null]]) {
    await report('dehumidifier', offset, on);
  }
  const result = await (await fetch(base + '/api/dashboard')).json();
  const household = result.householdEnergy;
  assert.equal(household.timeZone, 'Asia/Shanghai');
  assert.equal(household.devices[0].kwh, 1.5);
  assert.equal(household.devices[0].knownHours, 1.75);
  assert.equal(household.devices[1].kwh, 0.1);
  assert.equal(household.total.kwh, 1.6);
  assert.equal(household.total.costCny, 2.4);
  assert.equal(household.total.complete, false);
  assert.equal(household.daily.at(-3).devices[0].kwh, 0.5);
  assert.equal(household.daily.at(-2).devices[0].kwh, 1);
  assert.equal(household.daily.at(-2).devices[1].kwh, 0, '已记录关机显示零耗电');
  assert.equal(household.daily[0].total.kwh, null, '无记录的日期保持未知');
  assert.equal(result.latest.humidity, 55, '空调上报不能替换温湿度读数');
  assert(result.series7d.every(reading => reading.source !== 'air-conditioner'));
  const invalid = await fetch(base + '/api/readings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: 'air-conditioner', on: 'false' }),
  });
  assert.equal(invalid.status, 400, '开关字符串不能作为已开机状态计算');
  const html = await (await fetch(base + '/')).text();
  if (!html.includes('房间温湿度看板')) throw new Error('index missing');
  assert(html.includes('家庭用电总览'));
  console.log('smoke ok');
} finally {
  srv.kill();
}
