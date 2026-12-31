// 房间温湿度看板服务端：零依赖 Node + JSON 文件库。
// 只记录和展示数据，不控制任何设备。
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedReadings } from '../seed/seed.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3100);
const DATA_DIR = process.env.DATA_DIR || join(ROOT, 'data');
const DB_FILE = join(DATA_DIR, 'readings.json');
const CONFIG = {
  ownerName: process.env.OWNER_NAME || '甜筒',
  ratedLPerDay: Number(process.env.DEHUMIDIFIER_RATED_L_PER_DAY || 13),
  powerW: Number(process.env.DEHUMIDIFIER_POWER_W || 170),
  priceCny: Number(process.env.ELECTRICITY_PRICE_CNY || 1.5),
  backfillStart: process.env.BACKFILL_START || '',
};
const REPORT_TOKEN = process.env.REPORT_TOKEN || '';

mkdirSync(DATA_DIR, { recursive: true });
function loadDb() {
  if (!existsSync(DB_FILE)) {
    const db = { seeded: true, readings: seedReadings() };
    writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    return db;
  }
  return JSON.parse(readFileSync(DB_FILE, 'utf8'));
}
function saveDb(db) { writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
let db = loadDb();

// ---- 计算 ----
const HOUR = 3600e3;
function windowStats(readings, sinceMs) {
  const rows = readings.filter(r => r.ts >= sinceMs && r.humidity != null);
  if (!rows.length) return null;
  const hs = rows.map(r => r.humidity), ts = rows.map(r => r.temperature).filter(v => v != null);
  const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  return {
    count: rows.length,
    humidity: { max: Math.max(...hs), min: Math.min(...hs), avg: +avg(hs).toFixed(1) },
    temperature: ts.length ? { max: Math.max(...ts), min: Math.min(...ts), avg: +avg(ts).toFixed(1) } : null,
    belowMiteLinePct: Math.round(100 * hs.filter(h => h < 50).length / hs.length),
  };
}
// 开机时长积分：相邻记录间隔内按前一条的开关状态计，间隔超过 1 小时视为缺口不计。
function runtimeHours(readings, sinceMs, untilMs) {
  const rows = readings.filter(r => r.on != null).sort((a, b) => a.ts - b.ts);
  let hours = 0, known = 0;
  for (let i = 0; i < rows.length; i++) {
    const start = Math.max(rows[i].ts, sinceMs);
    const end = Math.min(i + 1 < rows.length ? rows[i + 1].ts : untilMs, untilMs);
    if (end <= start || end - rows[i].ts > HOUR) continue;
    known += (end - start) / HOUR;
    if (rows[i].on) hours += (end - start) / HOUR;
  }
  return { hours: +hours.toFixed(2), knownHours: +known.toFixed(2) };
}
// 能效比估算：额定值按室温/湿度衰减修正（压缩机除湿低温衰减明显），标注为估算非实测。
function efficiency(tempC, humidity) {
  const ratedKwhPerDay = CONFIG.powerW * 24 / 1000;
  const rated = CONFIG.ratedLPerDay / ratedKwhPerDay; // L/度电
  let factor = 1;
  if (tempC != null) factor *= Math.max(0.12, Math.min(1, (tempC - 2) / 28));
  if (humidity != null) factor *= Math.max(0.35, Math.min(1, humidity / 80));
  const estimated = rated * factor;
  return {
    ratedLPerKwh: +rated.toFixed(2),
    estimatedLPerKwh: +estimated.toFixed(2),
    estimatedLPerDay: +(estimated * ratedKwhPerDay).toFixed(1),
    note: '估算值：按额定除湿量与功率、当前室温湿度衰减修正，不是实测。',
  };
}
function recommendations(latest, stats24) {
  const tips = [];
  if (!latest || latest.humidity == null) return ['还没有真实读数：先按 README 接入采集上报。'];
  const h = latest.humidity, t = latest.temperature;
  if (h >= 65) tips.push('湿度偏高：关紧门窗，除湿机开干衣/连续模式全功率抽，先把湿度压到 55% 以下。');
  else if (h >= 50) tips.push('湿度在抑螨线附近：切智能模式、目标湿度设 45–50%，维持即可。');
  else if (h >= 40) tips.push('湿度已在抑螨区间（50% 以下）：智能模式维持 45% 左右，不用全功率。');
  else tips.push('湿度低于 40% 偏干：调高目标湿度或关机，避免喉咙皮肤干燥。');
  if (t != null && t < 16) tips.push('室温低，压缩机除湿衰减明显：冬天维持 55–60% 已算现实，升温（开暖气）能同时降相对湿度、提能效。');
  if (latest.on === false && h >= 55) tips.push('除湿机现在关着但湿度不低，建议开机。');
  if (stats24 && stats24.belowMiteLinePct < 30) tips.push('近 24 小时在抑螨线下的时间占比偏低，床品建议 60°C 热水洗一次杀螨。');
  return tips;
}
function dashboard() {
  const now = Date.now();
  const readings = [...db.readings].sort((a, b) => a.ts - b.ts);
  const latest = [...readings].reverse().find(r => r.humidity != null) || null;
  const stats24 = windowStats(readings, now - 24 * HOUR);
  const stats7d = windowStats(readings, now - 7 * 24 * HOUR);
  // 总耗电：回填段（BACKFILL_START 起、按连续运行估算）+ 记录段（真实开机时长积分）
  let backfillHours = 0;
  const firstRecordTs = readings.find(r => r.on != null)?.ts ?? now;
  if (CONFIG.backfillStart) {
    const start = Date.parse(CONFIG.backfillStart);
    if (!Number.isNaN(start) && start < firstRecordTs) backfillHours = (firstRecordTs - start) / HOUR;
  }
  const recorded = runtimeHours(readings, 0, now);
  const totalHours = backfillHours + recorded.hours;
  const energy = hours => ({
    runtimeHours: +hours.toFixed(1),
    kwh: +(hours * CONFIG.powerW / 1000).toFixed(2),
    costCny: +(hours * CONFIG.powerW / 1000 * CONFIG.priceCny).toFixed(2),
  });
  return {
    ownerName: CONFIG.ownerName,
    seeded: db.seeded === true,
    config: CONFIG,
    latest,
    series24h: readings.filter(r => r.ts >= now - 24 * HOUR),
    series7d: readings.filter(r => r.ts >= now - 7 * 24 * HOUR),
    stats24, stats7d,
    efficiency: efficiency(latest?.temperature, latest?.humidity),
    energyEstimate: { perHour: energy(1), per8h: energy(8), per24h: energy(24) },
    totalEnergy: { ...energy(totalHours), backfillHours: +backfillHours.toFixed(1), recordedHours: recorded.hours, backfillNote: backfillHours ? '含回填估算段（接入起按连续运行算），其余按记录的真实开机时长累计。' : '按记录的真实开机时长累计。' },
    recommendations: recommendations(latest, stats24),
  };
}

// ---- HTTP ----
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'content-type': type });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') {
    return send(res, 200, readFileSync(join(ROOT, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && url.pathname === '/client/app.js') {
    return send(res, 200, readFileSync(join(ROOT, 'client/app.js'), 'utf8'), 'text/javascript; charset=utf-8');
  }
  if (req.method === 'GET' && url.pathname === '/api/dashboard') return send(res, 200, dashboard());
  if (req.method === 'POST' && url.pathname === '/api/readings') {
    if (REPORT_TOKEN && req.headers['x-report-token'] !== REPORT_TOKEN) return send(res, 401, { error: 'bad token' });
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'invalid json' }); }
    // 主数据以除湿机实时读数为准；读不到时 humidity/temperature 传 null 并带 error，曲线留缺口不补点。
    const reading = {
      ts: body.ts ? Date.parse(body.ts) : Date.now(),
      source: body.source || 'dehumidifier',
      humidity: body.humidity ?? null,
      temperature: body.temperature ?? null,
      on: body.on ?? null,
      mode: body.mode ?? null, // 0 智能 / 1 睡眠 / 2 干衣
      targetHumidity: body.targetHumidity ?? null,
      error: body.error ?? null,
    };
    if (Number.isNaN(reading.ts)) return send(res, 400, { error: 'invalid ts' });
    if (db.seeded) { db = { seeded: false, readings: [] }; } // 第一条真实上报清掉示例种子
    db.readings.push(reading);
    saveDb(db);
    return send(res, 201, { ok: true, reading });
  }
  return send(res, 404, { error: 'not found' });
});
server.listen(PORT, () => console.log(`room-climate-dashboard http://localhost:${PORT}`));
