// 看板前端：只展示，不控制设备。数据来自 /api/dashboard。
let data = null, range = '24h';
const $ = id => document.getElementById(id);

function chart(rows, key, color, refLines = []) {
  const pts = rows.filter(r => r[key] != null);
  if (pts.length < 2) return '<p class="muted">记录还不够，攒满一天后趋势才完整。</p>';
  const W = 820, H = 180, pad = 28;
  const xs = pts.map(r => r.ts), ys = pts.map(r => r[key]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys, ...refLines.map(l => l.value)), y1 = Math.max(...ys, ...refLines.map(l => l.value));
  if (y1 - y0 < 4) { y0 -= 2; y1 += 2; }
  const X = t => pad + (t - x0) / (x1 - x0 || 1) * (W - pad * 2);
  const Y = v => H - pad - (v - y0) / (y1 - y0) * (H - pad * 2);
  // 缺口断开：相邻间隔 > 1 小时分段，不补点
  let d = '', prev = null;
  for (const r of pts) {
    d += (prev == null || r.ts - prev > 3600e3 ? 'M' : 'L') + X(r.ts).toFixed(1) + ' ' + Y(r[key]).toFixed(1) + ' ';
    prev = r.ts;
  }
  const refs = refLines.map(l =>
    `<line x1="${pad}" x2="${W - pad}" y1="${Y(l.value)}" y2="${Y(l.value)}" stroke="#c9b48a" stroke-dasharray="5 4"/>` +
    `<text x="${W - pad}" y="${Y(l.value) - 4}" font-size="11" fill="#8a7d68" text-anchor="end">${l.label}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}">${refs}<path d="${d}" fill="none" stroke="${color}" stroke-width="2"/></svg>`;
}

function render() {
  if (!data) return;
  $('title').textContent = `${data.ownerName}的房间温湿度看板`;
  $('seed-note').textContent = data.seeded ? '当前是虚构示例数据，第一条真实上报后自动清掉。' : '';
  const l = data.latest;
  $('humidity').textContent = l?.humidity ?? '--';
  $('zone').textContent = l?.humidity == null ? '' :
    l.humidity >= 65 ? '潮湿' : l.humidity >= 50 ? '接近抑螨线' : l.humidity >= 40 ? '抑螨舒适区' : '偏干';
  $('latest-meta').textContent = l ? `温度 ${l.temperature ?? '--'}°C · ${new Date(l.ts).toLocaleString('zh-CN')} · 来源：除湿机` : '暂无读数';
  const rows = range === '24h' ? data.series24h : data.series7d;
  $('chart-humidity').innerHTML = chart(rows, 'humidity', '#b98a44', [{ value: 50, label: '50% 抑螨线' }, { value: 40, label: '40% 偏干线' }]);
  $('chart-temperature').innerHTML = chart(rows, 'temperature', '#7a9e7e');
  const s = range === '24h' ? data.stats24 : data.stats7d;
  $('stats').textContent = s ? `湿度 最高 ${s.humidity.max}% / 最低 ${s.humidity.min}% / 平均 ${s.humidity.avg}% · 在抑螨线下 ${s.belowMiteLinePct}% 的时间` : '';
  $('tips').innerHTML = data.recommendations.map(t => `<li>${t}</li>`).join('');
  const e = data.efficiency;
  $('efficiency').innerHTML = `额定 ${e.ratedLPerKwh} L/度电<br>当前估算 ${e.estimatedLPerKwh} L/度电（约 ${e.estimatedLPerDay} L/天）<br><span class="muted">${e.note}</span>`;
  const en = data.energyEstimate;
  $('energy').innerHTML = `功率 ${data.config.powerW}W · 电价 ${data.config.priceCny} 元/度<br>每小时 ${en.perHour.kwh} 度 · ¥${en.perHour.costCny}<br>8 小时 ${en.per8h.kwh} 度 · ¥${en.per8h.costCny}<br>24 小时 ${en.per24h.kwh} 度 · ¥${en.per24h.costCny}`;
  const t = data.totalEnergy;
  $('total').innerHTML = `运行 ${t.runtimeHours} 小时<br>共 ${t.kwh} 度 · ¥${t.costCny}<br><span class="muted">${t.backfillNote}</span>`;
}
$('btn-24h').onclick = () => { range = '24h'; $('btn-24h').classList.add('active'); $('btn-7d').classList.remove('active'); render(); };
$('btn-7d').onclick = () => { range = '7d'; $('btn-7d').classList.add('active'); $('btn-24h').classList.remove('active'); render(); };
fetch('/api/dashboard').then(r => r.json()).then(d => { data = d; render(); });
