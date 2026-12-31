// 看板前端：只展示，不控制设备。数据来自 /api/dashboard。
let data = null, range = '24h', loadedAt;
let clearTrendReading = () => {};
const $ = id => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * 将一条采集记录整理成提示卡和键盘播报共用的内容。
 * @param {object} reading 同一时刻的湿度和温度记录
 * @returns {{time: string, humidity: string, temperature: string}} 采集时间和带单位的读数
 */
function describeReading(reading) {
  return {
    time: `${dateFormat.format(reading.ts)} ${timeFormat.format(reading.ts)}`,
    humidity: reading.humidity == null ? '—' : `${reading.humidity}%`,
    temperature: reading.temperature == null ? '—' : `${reading.temperature}°C`
  };
}

/**
 * 绘制所选时段的曲线，并将鼠标、点按和键盘选中的读数交给两张图同步标记。
 * @param {HTMLElement} container 曲线和读数提示的容器
 * @param {object[]} rows 时段内按时间排序的上报记录
 * @param {string} key 读数字段，humidity 为湿度，temperature 为温度
 * @param {number} end 时段结束时间戳
 * @param {function} inspect 同步选中记录和读数提示的入口
 * @returns {function|undefined} 有趋势数据时，返回更新图上标记的方法
 */
function renderChart(container, rows, key, end, inspect) {
  const pts = rows.filter(r => r[key] != null);
  if (pts.length < 2) {
    container.innerHTML = '<p class="muted plot-empty">暂无足够记录</p>';
    return;
  }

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

  // 本项读数缺失，或两次有效读数相隔超过 1 小时，都会断开曲线。
  const maxGap = 3600e3;
  const segmentStarts = new Set();
  let d = '', prev = null;
  for (const r of rows) {
    if (r[key] == null) {
      prev = null;
      continue;
    }
    const newSegment = prev == null || r.ts - prev > maxGap;
    if (newSegment) segmentStarts.add(r);
    d += (newSegment ? 'M' : 'L') + X(r.ts).toFixed(1) + ' ' + Y(r[key]).toFixed(1) + ' ';
    prev = r.ts;
  }
  // 两侧都是缺口的真实读数仍以独立圆点显示。
  const isolated = pts.filter((r, i) => segmentStarts.has(r) && (i === pts.length - 1 || segmentStarts.has(pts[i + 1])))
    .map(r => `<circle class="chart-sample" cx="${X(r.ts)}" cy="${Y(r[key])}" r="2.5"/>`).join('');
  const grid = ticks.map(v => {
    const y = Y(v);
    const reference = humidity && (v === 40 || v === 50);
    const lineClass = reference ? 'chart-reference' : 'chart-grid';
    return `<line class="${lineClass}" x1="${left}" x2="${W - right}" y1="${y}" y2="${y}"/>` +
      `<text x="${left - 6}" y="${y + 4}" text-anchor="end">${v}${humidity ? '%' : '°'}</text>`;
  }).join('');
  const labels = [start, (start + end) / 2, end].map((time, i) => {
    const date = dateFormat.format(time);
    const label = range === '7d' ? date : i === 1 ? timeFormat.format(time) : `${date} ${timeFormat.format(time)}`;
    return `<text x="${X(time)}" y="${H - 3}" text-anchor="${['start', 'middle', 'end'][i]}">${label}</text>`;
  }).join('');
  const label = humidity ? '湿度趋势' : '温度趋势';
  const unit = humidity ? '%' : '°C';
  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}" tabindex="0">` +
    `<desc>最低 ${low}${unit}，最高 ${high}${unit}。按左右方向键查看读数，按 Esc 关闭。</desc>` +
    `<g class="chart-axis">${grid}${labels}</g>` +
    `<path class="chart-line" d="${d}" fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    isolated +
    `<g class="chart-probe" aria-hidden="true" hidden><line y1="${top}" y2="${bottom}" vector-effect="non-scaling-stroke"/><circle r="4"/></g>` +
    `<rect class="chart-hit-area" x="${left}" y="${top}" width="${W - left - right}" height="${bottom - top}"/>` +
    '</svg><div class="chart-tooltip" aria-hidden="true" hidden><time></time><div class="chart-tooltip-values">' +
    '<span>湿度<strong data-humidity-value></strong></span><span>温度<strong data-temperature-value></strong></span></div></div>';

  const svg = container.querySelector('svg');
  const probe = svg.querySelector('.chart-probe');
  const marker = probe.querySelector('circle');
  const hitArea = svg.querySelector('.chart-hit-area');
  const tooltip = container.querySelector('.chart-tooltip');
  const tooltipTime = tooltip.querySelector('time');
  const tooltipHumidity = tooltip.querySelector('[data-humidity-value]');
  const tooltipTemperature = tooltip.querySelector('[data-temperature-value]');
  let selectedIndex = pts.length - 1;

  /**
   * 选中最接近指针的实际采集点，缺口中间收起提示。
   * @param {PointerEvent} event 鼠标移动或手机点按事件
   */
  function inspectPointer(event) {
    const box = svg.getBoundingClientRect();
    const x = (event.clientX - box.left) * W / box.width;
    const nextIndex = pts.findIndex(r => X(r.ts) >= x);
    const beforeIndex = nextIndex < 0 ? pts.length - 1 : nextIndex - 1;
    const before = pts[beforeIndex];
    const after = pts[nextIndex];
    const useAfter = !before || (after && X(after.ts) - x < x - X(before.ts));
    const index = useAfter ? nextIndex : beforeIndex;
    const pixelsPerUnit = box.width / W;
    const distance = Math.abs(X(pts[index].ts) - x) * pixelsPerUnit;
    const inGap = before && after && segmentStarts.has(after);
    const endTolerance = inGap ? Math.min(6, (X(after.ts) - X(before.ts)) * pixelsPerUnit / 4) : 6;
    if ((!before || !after || inGap) && distance > endTolerance) {
      inspect();
      return;
    }
    selectedIndex = index;
    inspect(pts[index], container);
  }

  hitArea.onpointermove = event => { if (event.pointerType !== 'touch') inspectPointer(event); };
  hitArea.onpointerdown = event => { if (event.pointerType === 'touch') inspectPointer(event); };
  hitArea.onpointerleave = event => { if (event.pointerType !== 'touch') inspect(); };
  hitArea.onpointercancel = () => inspect();
  svg.onfocus = () => { if (svg.matches(':focus-visible')) inspect(pts[selectedIndex], container, true); };
  svg.onblur = () => inspect();
  svg.onkeydown = event => {
    switch (event.key) {
      case 'ArrowLeft': selectedIndex = Math.max(0, selectedIndex - 1); break;
      case 'ArrowRight': selectedIndex = Math.min(pts.length - 1, selectedIndex + 1); break;
      case 'Home': selectedIndex = 0; break;
      case 'End': selectedIndex = pts.length - 1; break;
      case 'Escape': inspect(); return;
      default: return;
    }
    event.preventDefault();
    inspect(pts[selectedIndex], container, true);
  };

  /**
   * 更新本图的时间线和数据点，只在正在查看的曲线上显示提示卡。
   * @param {object|undefined} reading 选中的实际记录，未选中时清除标记
   * @param {HTMLElement} activeContainer 当前操作的曲线容器
   * @param {object} details 两项读数的显示文本
   */
  return function showReading(reading, activeContainer, details) {
    if (!reading) {
      tooltip.hidden = true;
      probe.setAttribute('hidden', '');
      return;
    }

    const pointX = X(reading.ts);
    probe.setAttribute('transform', `translate(${pointX} 0)`);
    probe.removeAttribute('hidden');
    marker.toggleAttribute('hidden', reading[key] == null);
    if (reading[key] != null) marker.setAttribute('cy', Y(reading[key]));
    tooltip.hidden = activeContainer !== container;
    if (tooltip.hidden) return;

    tooltipTime.dateTime = new Date(reading.ts).toISOString();
    tooltipTime.textContent = details.time;
    tooltipHumidity.textContent = details.humidity;
    tooltipTemperature.textContent = details.temperature;

    // 优先在数据点右侧显示；两侧都放不下时，放到点的上方或下方。
    const box = svg.getBoundingClientRect();
    const surface = container.getBoundingClientRect();
    const markerLeft = box.left - surface.left + pointX * box.width / W;
    const markerTop = box.top - surface.top + Y(reading[key]) * box.height / H;
    const plotTop = box.top - surface.top + top * box.height / H;
    const plotBottom = box.top - surface.top + bottom * box.height / H;
    const offset = 12;
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
    const rightFits = markerLeft + offset + width <= surface.width;
    const leftFits = markerLeft - offset - width >= 0;
    let left = rightFits ? markerLeft + offset : markerLeft - offset - width;
    let tooltipTop = markerTop - height / 2;
    if (!rightFits && !leftFits) {
      left = Math.max(0, Math.min(markerLeft - width / 2, surface.width - width));
      tooltipTop = markerTop >= plotTop + height + offset ? markerTop - height - offset : markerTop + offset;
    }
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(plotTop, Math.min(tooltipTop, plotBottom - height))}px`;
  };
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
  const readouts = [];
  // 两张图用同一条采集记录定位，另一项缺测时只显示时间线。
  const inspect = (reading, activeContainer, announce = false) => {
    const details = reading ? describeReading(reading) : null;
    readouts.forEach(show => show?.(reading, activeContainer, details));
    if (!details || announce) {
      $('trend-announcement').textContent = details
        ? `${details.time}，湿度 ${details.humidity}，温度 ${details.temperature}`
        : '';
    }
  };
  readouts.push(
    renderChart($('chart-humidity'), rows, 'humidity', end, inspect),
    renderChart($('chart-temperature'), rows, 'temperature', end, inspect)
  );
  clearTrendReading = inspect;
  $('trend-announcement').textContent = '';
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
 * 真实读数超过两个采集周期未更新时，提醒用户正在查看最近一次记录。
 */
function renderReadingAge() {
  if (!data) return;
  const minutes = data.latest ? Math.floor((Date.now() - data.latest.ts) / 60000) : 0;
  const stale = !data.seeded && minutes >= 30;
  const badge = $('stale-note');
  badge.hidden = !stale;
  if (stale) {
    const age = minutes >= 1440 ? `${Math.floor(minutes / 1440)} 天`
      : minutes >= 60 ? `${Math.floor(minutes / 60)} 小时` : `${minutes} 分钟`;
    badge.textContent = `${age}未更新`;
  }
  $('humidity-label').textContent = stale ? '最近湿度' : '当前湿度';
  $('temperature-label').textContent = stale ? '最近温度' : '当前温度';
  $('advice-title').textContent = stale ? '上次建议' : '除湿建议';
}

/**
 * 展示近七个北京时间自然日的分设备用电、每日明细与已记录合计。
 * 未接入的设备显示缺测提示，所有合计只包含已知开关状态覆盖的时段。
 */
function renderHouseholdEnergy() {
  const energy = data.householdEnergy;
  const amount = value => value == null ? '—' : value.toFixed(2);
  $('household-period').textContent = `${energy.startDate.slice(5).replace('-', '/')}—${energy.endDate.slice(5).replace('-', '/')}`;
  $('household-kwh').textContent = amount(energy.total.kwh);
  $('household-coverage').textContent = energy.total.complete ? '空调 + 除湿机' : '空调 + 除湿机 · 数据不完整';
  $('household-cost').textContent = energy.total.costCny == null ? '暂无记录' : `约 ¥${amount(energy.total.costCny)}`;
  for (const device of energy.devices) {
    const prefix = device.source === 'air-conditioner' ? 'ac' : 'dehumidifier';
    $(`${prefix}-kwh`).textContent = amount(device.kwh);
    $(`${prefix}-cost`).textContent = device.kwh == null ? '待上报' : '';
    $(`${prefix}-cost`).hidden = device.kwh != null;
    $(`${prefix}-coverage`).textContent = `${device.powerW} W · 已记录 ${device.knownHours} 小时 · 开机 ${device.runtimeHours} 小时${device.complete ? '' : ' · 记录不完整'}`;
  }
  $('household-days').innerHTML = energy.daily.map(day => {
    const [ac, dehumidifier] = day.devices;
    return `<tr><th scope="row"><time datetime="${day.date}">${day.date.slice(5).replace('-', '/')}</time>${day.date === energy.endDate ? ' 今天' : ''}</th>` +
      `<td>${amount(ac.kwh)}</td><td>${amount(dehumidifier.kwh)}</td><td><strong>${amount(day.total.kwh)}</strong>${day.total.complete || day.total.kwh == null ? '' : '*'}</td></tr>`;
  }).join('');
  $('household-energy').hidden = false;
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
  renderReadingAge();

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
  renderHouseholdEnergy();
  renderTrend();
}

$('btn-24h').onclick = () => { range = '24h'; renderTrend(); };
$('btn-7d').onclick = () => { range = '7d'; renderTrend(); };
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.chart-hit-area')) clearTrendReading();
});

/**
 * 请求最新的看板数据。刷新失败时继续显示已加载的读数，并提示可以重试。
 */
async function loadDashboard() {
  const refresh = $('refresh-dashboard');
  if (refresh.getAttribute('aria-busy') === 'true') return;
  refresh.setAttribute('aria-busy', 'true');
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 10000);
  try {
    const response = await fetch('/api/dashboard', { cache: 'no-store', signal: request.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    loadedAt = Date.now();
    $('refresh-error').hidden = true;
    render();
  } catch {
    if (data) {
      $('refresh-error').hidden = false;
    } else {
      $('latest-meta').textContent = '加载失败，请刷新重试';
      $('chart-humidity').textContent = '';
      $('chart-temperature').textContent = '';
    }
  } finally {
    clearTimeout(timeout);
    refresh.removeAttribute('aria-busy');
  }
}

$('refresh-dashboard').onclick = loadDashboard;
// 页面在前台时每分钟尝试更新，正在对照曲线时等下一轮再刷新。
setInterval(() => {
  if (document.hidden) return;
  renderReadingAge();
  if (!document.querySelector('.chart-tooltip:not([hidden])')) loadDashboard();
}, 60000);
loadDashboard();
