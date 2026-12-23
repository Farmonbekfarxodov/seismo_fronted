// Me'yor yo'lagi: har bir kun uchun UNDAN OLDINGI 1 yildagi o'lchovlarning
// o'rtachasi ± 2σ. Kunning o'z qiymati hisobga kirmaydi, aks holda keskin
// sakrash yo'lakni o'zi kengaytirib, "me'yorda" bo'lib ko'rinardi.
export const BAND_WINDOW_DAYS = 365;
export const BAND_SIGMA = 2;
// Shundan kam o'lchov bo'lsa, me'yor hisoblanmaydi. Haftada bir o'lchanadigan
// quduqlarda bir yilda 50 tacha o'lchov bo'ladi, shuning uchun chegara past.
export const BAND_MIN_POINTS = 20;

const DAY_MS = 86_400_000;

/**
 * points — sana bo'yicha tartiblangan [{ date: "YYYY-MM-DD", value }].
 * Shu tartibda { lower, upper, outside } yoki (ma'lumot kam bo'lsa) null qaytadi.
 */
export function rollingBand(points) {
  if (!points.length) return [];
  // Katta sonlarda (masalan 1000 atrofida) kvadratlar yig'indisi aniqlikni
  // yo'qotmasligi uchun qiymatlar avval markazga suriladi
  const center = points.reduce((s, p) => s + p.value, 0) / points.length;
  const times = points.map((p) => Date.parse(p.date));

  let first = 0, sum = 0, sumSq = 0;
  return points.map((p, i) => {
    if (i > 0) {
      const v = points[i - 1].value - center;
      sum += v;
      sumSq += v * v;
    }
    while (first < i && times[i] - times[first] > BAND_WINDOW_DAYS * DAY_MS) {
      const v = points[first].value - center;
      sum -= v;
      sumSq -= v * v;
      first += 1;
    }
    const n = i - first;
    if (n < BAND_MIN_POINTS) return null;

    const mean = sum / n;
    const sd = Math.sqrt(Math.max(0, (sumSq - n * mean * mean) / (n - 1)));
    const half = BAND_SIGMA * sd;
    // Qiymat yil davomida o'zgarmasa σ = 0: yaxlitlash xatosi chiqish sanalmasin
    const tolerance = 1e-6 * Math.max(1e-6, Math.abs(p.value));
    return {
      lower: center + mean - half,
      upper: center + mean + half,
      outside: Math.abs(p.value - center - mean) > half + tolerance,
    };
  });
}
