// 看板前端：只展示，不控制设备。数据来自 /api/dashboard。
let data = null, range = '24h', loadedAt;
const $ = id => document.getElementById(id);

/**
 * 按所选时段绘制湿度或温度曲线，两张图共用时间刻度。
 * @param {object[]} rows 时段内按时间排序的上报记录
 * @param {string} key 读数字段，humidity 为湿度，temperature 为温度
 * @param {number} end 时段结束时间戳
 * @returns {string} 趋势图或数据不足时的提示
 */
function chart(rows, key, end) {
  const pts = rows.filter(r => r[key] != null);
  if (pts.length < 2) return '<p class="muted plot-empty">暂无足够记录</p>';

  const humidity = key === 'humidity';
  const W = 360, H = 136, left = 43, right = 10, top = 11, bottom = 110;
  const start = Math.min(rows[0].ts, end - (range === '24h' ? 24 : 168) * 3600e3);
  const values = pts.map(r => r[key]);
  const low = Math.min(...values), high = Math.max(...values);
  let y0 = Math.floor(low), y1 = Math.ceil(high);
  if (humidity) {
    y0 = Math.min(40, Math.floor(y0 / 10) * 10);
    y1 = Math.max(50, Math.ceil(y1 / 10) * 10);
  } else if (y1 - y0 < 4) {
    y0 -= 2;
    y1 += 2;
  }
  const ticks = humidity ? [...new Set([y0, 40, 50, y1])] : [y0, Math.round((y0 + y1) / 2), y1];
  const X = t => left + (t - start) / (end - start) * (W - left - right);
  const Y = v => bottom - (v - y0) / (y1 - y0) * (bottom - top);

  // 相邻有效读数间隔超过 1 小时就断开曲线，不补点。
  let d = '', prev = null;
  for (const r of pts) {
    d += (prev == null || r.ts - prev > 3600e3 ? 'M' : 'L') + X(r.ts).toFixed(1) + ' ' + Y(r[key]).toFixed(1) + ' ';
    prev = r.ts;
  }
  const grid = ticks.map(v => {
    const y = Y(v);
    const reference = humidity && (v === 40 || v === 50);
    const lineClass = reference ? 'chart-reference' : 'chart-grid';
    return `<line class="${lineClass}" x1="${left}" x2="${W - right}" y1="${y}" y2="${y}"/>` +
      `<text x="${left - 6}" y="${y + 4}" text-anchor="end">${v}${humidity ? '%' : '°'}</text>`;
  }).join('');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
  const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const labels = [start, (start + end) / 2, end].map((time, i) => {
    const date = dateFormat.format(time);
    const label = range === '7d' ? date : i === 1 ? timeFormat.format(time) : `${date} ${timeFormat.format(time)}`;
    return `<text x="${X(time)}" y="${H - 3}" text-anchor="${['start', 'middle', 'end'][i]}">${label}</text>`;
  }).join('');
  const label = humidity ? '湿度趋势' : '温度趋势';
  const unit = humidity ? '%' : '°C';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">` +
    `<desc>最低 ${low}${unit}，最高 ${high}${unit}</desc>` +
    `<g class="chart-axis">${grid}${labels}</g>` +
    `<path class="chart-line" d="${d}" fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    '</svg>';
}

/**
 * 切换趋势时段，同时更新曲线、湿度统计和切换按钮状态。
 */
function renderTrend() {
  $('btn-24h').setAttribute('aria-pressed', String(range === '24h'));
  $('btn-7d').setAttribute('aria-pressed', String(range === '7d'));
  if (!data) return;
  const rows = range === '24h' ? data.series24h : data.series7d;
  const end = Math.max(loadedAt, rows.at(-1)?.ts ?? 0);
  $('chart-humidity').innerHTML = chart(rows, 'humidity', end);
  $('chart-temperature').innerHTML = chart(rows, 'temperature', end);
  const s = range === '24h' ? data.stats24 : data.stats7d;
  $('stats').hidden = !s;
  if (s) {
    $('avg-humidity').textContent = `${s.humidity.avg}%`;
    $('max-humidity').textContent = `${s.humidity.max}%`;
    $('min-humidity').textContent = `${s.humidity.min}%`;
    $('below-mite-line').textContent = `${s.belowMiteLinePct}%`;
  }
}

/**
 * 展示最新读数、湿度刻度、首条除湿建议和设备用电信息。
 */
function render() {
  $('title').textContent = `${data.ownerName}的房间温湿度`;
  $('seed-note').hidden = !data.seeded;
  const l = data.latest;
  const humidity = l?.humidity;
  const temperature = l?.temperature;
  $('humidity').textContent = humidity ?? '—';
  $('humidity-unit').hidden = humidity == null;
  $('temperature').textContent = temperature ?? '—';
  $('temperature-unit').hidden = temperature == null;

  const zone = $('zone');
  const scale = $('humidity-scale');
  zone.hidden = humidity == null;
  scale.hidden = humidity == null;
  if (humidity != null) {
    zone.textContent = humidity >= 65 ? '潮湿' : humidity >= 50 ? '偏湿' : humidity >= 40 ? '适宜' : '偏干';
    $('current').dataset.tone = humidity >= 65 || humidity < 40 ? 'alert' : humidity >= 50 ? 'watch' : 'ok';
    scale.style.setProperty('--humidity-position', `${Math.max(0, Math.min(100, humidity))}%`);
  }
  $('latest-meta').textContent = l
    ? `除湿机 · ${new Date(l.ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`
    : '暂无读数';

  const [tip, ...moreTips] = data.recommendations;
  $('advice').hidden = false;
  $('main-tip').textContent = l ? tip.replace(/^[^：]+：/, '') : '收到读数后提供建议。';
  $('more-tips').hidden = !moreTips.length;
  $('tips').replaceChildren(...moreTips.map(text => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  }));

  const e = data.efficiency;
  $('efficiency').innerHTML = `<p>估算 <strong>${e.estimatedLPerKwh} L/度</strong> · ${e.estimatedLPerDay} L/天</p>` +
    `<p class="muted">额定 ${e.ratedLPerKwh} L/度</p>`;
  const en = data.energyEstimate;
  $('energy-config').textContent = `${data.config.powerW} W · ${data.config.priceCny} 元/度`;
  $('energy').innerHTML = [en.perHour, en.per8h, en.per24h].map(item =>
    `<tr><th scope="row">${item.runtimeHours} 小时</th><td>${item.kwh} 度</td><td>¥${item.costCny}</td></tr>`).join('');
  const t = data.totalEnergy;
  $('total').innerHTML = `<p><strong>${t.kwh} 度</strong> · ¥${t.costCny}</p>` +
    `<p>运行 ${t.runtimeHours} 小时</p><p class="muted">${t.backfillNote}</p>`;
  $('device').hidden = false;
  renderTrend();
}

$('btn-24h').onclick = () => { range = '24h'; renderTrend(); };
$('btn-7d').onclick = () => { range = '7d'; renderTrend(); };
fetch('/api/dashboard').then(r => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}).then(d => {
  data = d;
  loadedAt = Date.now();
  render();
}).catch(() => {
  $('latest-meta').textContent = '加载失败，请刷新重试';
  $('chart-humidity').textContent = '';
  $('chart-temperature').textContent = '';
});
