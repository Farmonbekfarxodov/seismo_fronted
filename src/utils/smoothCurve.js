// Silliq egri chiziq: har bir t uchun yaqin o'lchovlarga (Gauss vazni bilan)
// to'g'ri chiziq moslanadi. Oddiy sirpanuvchi o'rtachadan farqi: oynaning
// chetlarida ko'tarilish yoki pasayishni yassilab yubormaydi.
//
// times, values — o'lchovlar (kun, qiymat); grid — natija kerak bo'lgan t lar;
// bandwidth — silliqlash kengligi, kun. Atrofida maxDistance kundan yaqin
// o'lchov bo'lmagan joyda null qaytadi: chiziq o'lchanmagan kunlarni to'ldirmaydi.
export function smoothCurve(times, values, grid, bandwidth, maxDistance) {
  const first = times[0], last = times[times.length - 1];
  return grid.map((t) => {
    if (t < first || t > last) return null;
    let nearest = Infinity;
    let w0 = 0, w1 = 0, w2 = 0, y0 = 0, y1 = 0;
    for (let i = 0; i < times.length; i += 1) {
      const d = times[i] - t;
      nearest = Math.min(nearest, Math.abs(d));
      const w = Math.exp(-0.5 * (d / bandwidth) ** 2);
      w0 += w;
      w1 += w * d;
      w2 += w * d * d;
      y0 += w * values[i];
      y1 += w * d * values[i];
    }
    if (nearest > maxDistance) return null;
    const det = w0 * w2 - w1 * w1;
    return det > 1e-9 * w0 * w0 ? (w2 * y0 - w1 * y1) / det : y0 / w0;
  });
}

// Yorliqlar ustma-ust tushmasligi uchun ularni vertikal suradi. Tartib
// saqlanadi, natija [min, max] ichida qoladi.
export function spreadLabels(positions, gap, min, max) {
  const order = positions.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const step = Math.min(gap, (max - min) / Math.max(1, order.length - 1));
  order.forEach((o, k) => {
    o.y = Math.max(o.y, k === 0 ? min : order[k - 1].y + step);
  });
  for (let k = order.length - 1; k >= 0; k -= 1) {
    order[k].y = Math.min(order[k].y, k === order.length - 1 ? max : order[k + 1].y - step);
  }
  const out = [];
  for (const { y, i } of order) out[i] = y;
  return out;
}
