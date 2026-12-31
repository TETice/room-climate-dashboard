// 虚构示例种子：相对当前时间生成，打开页面就是满的。
// 第一条真实上报写入时服务端会自动清掉种子；也可以删掉 data/ 回到种子。
export function seedReadings() {
  const now = Date.now();
  const rows = [];
  for (let i = 7 * 24 * 4; i >= 0; i--) {
    const ts = now - i * 15 * 60e3;
    const dayPhase = Math.sin((ts / 3600e3 % 24) / 24 * Math.PI * 2);
    rows.push({
      ts,
      source: 'dehumidifier',
      humidity: Math.round(58 + dayPhase * 7 - (7 * 24 * 4 - i) / 60),
      temperature: +(17 + dayPhase * 2).toFixed(1),
      on: true,
      mode: 0,
      targetHumidity: 50,
      error: null,
      sample: true,
    });
    rows.push({ ts, source: 'air-conditioner', on: dayPhase > 0, sample: true });
  }
  return rows;
}
