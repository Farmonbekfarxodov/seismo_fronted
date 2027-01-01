/**
 * Uzoq yuklashni bo'laklarga bo'lib yuborish.
 *
 * Bitta katta so'rov server chegarasidan (120 soniya) oshsa uzilib qoladi.
 * Shuning uchun stansiyalar yoki sanalar bo'yicha kichik so'rovlar ketma-ket
 * yuboriladi: har biri bazaga alohida yoziladi, biri uzilsa qolgani saqlanadi.
 */

/** "YYYY-MM-DD" oralig'ini ko'pi bilan `days` kunlik bo'laklarga ajratadi. */
export function splitDates(start, end, days) {
  const DAY = 24 * 60 * 60 * 1000;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const last = Date.parse(end);
  const parts = [];
  for (let from = Date.parse(start); from <= last; from += days * DAY) {
    parts.push({ start: iso(from), end: iso(Math.min(from + (days - 1) * DAY, last)) });
  }
  return parts;
}

/**
 * `send(part)` ni har bo'lak uchun navbat bilan chaqiradi.
 *
 * Ketma-ket 2 ta bo'lak xato bersa to'xtaydi (manba javob bermayapti) va
 * qolgan bo'laklarni ham yuklanmagan deb qaytaradi.
 * Qaytaradi: { done: [{part, data}], failed: [{part, error}] }
 */
export async function runParts(parts, send, onProgress) {
  const done = [];
  const failed = [];
  let failedInRow = 0;
  for (let i = 0; i < parts.length; i++) {
    if (failedInRow >= 2) {
      failed.push(...parts.slice(i).map((part) => ({ part, error: null })));
      break;
    }
    onProgress?.(i + 1, parts.length, parts[i]);
    try {
      done.push({ part: parts[i], data: await send(parts[i]) });
      failedInRow = 0;
    } catch (error) {
      failed.push({ part: parts[i], error });
      failedInRow += 1;
    }
  }
  return { done, failed };
}
