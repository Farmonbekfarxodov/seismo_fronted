// To'yinish egri chizig'i: y = a + b·(1 − exp(−t/τ)). Kitobdagi sxemalarning
// shakli shu: qiymat avval tez, keyin sekinlashib o'zgaradi. Formula faqat
// o'sadi yoki faqat pasayadi, o'lchovlar shunday bo'lmasa R² past chiqadi.
//
// τ 0.05·T dan 5·T gacha 81 ta qiymatda sinaladi, a va b har birida eng kichik
// kvadratlar usulida topiladi (geochem_anomaly_plot.html dagi hisobning o'zi).
// times 0 dan boshlab o'sish tartibida. O'zgarish bo'lmasa null qaytadi.
export function fitSaturation(times, values) {
  const n = times.length;
  if (Math.min(...values) === Math.max(...values)) return null;
  const last = times[n - 1];
  const meanY = values.reduce((s, v) => s + v, 0) / n;
  const total = values.reduce((s, v) => s + (v - meanY) ** 2, 0);

  let best = null;
  for (let k = 0; k <= 80; k += 1) {
    const tau = last * 0.05 * 100 ** (k / 80);
    const x = times.map((t) => 1 - Math.exp(-t / tau));
    const meanX = x.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0;
    x.forEach((v, i) => {
      sxy += (v - meanX) * (values[i] - meanY);
      sxx += (v - meanX) ** 2;
    });
    if (!sxx) continue;
    const b = sxy / sxx;
    const a = meanY - b * meanX;
    const sse = x.reduce((s, v, i) => s + (values[i] - a - b * v) ** 2, 0);
    if (!best || sse < best.sse) best = { a, b, tau, sse };
  }
  if (!best || !best.b) return null;
  return {
    r2: 1 - best.sse / total,
    at: (t) => best.a + best.b * (1 - Math.exp(-t / best.tau)),
  };
}
