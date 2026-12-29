import Plotly from "plotly.js-dist-min";

// Grafik o'qidagi oy nomlari interfeys tilida chiqishi uchun (Plotly'da
// tayyor o'zbekcha lug'at yo'q, standart holatda oylar inglizcha chiqadi).
// Komponentda ishlatish: config={{ locale: lang }}
const FORMATS = {
  uz: {
    months: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul",
      "avgust", "sentabr", "oktabr", "noyabr", "dekabr"],
    shortMonths: ["yan", "fev", "mar", "apr", "may", "iyn", "iyl",
      "avg", "sen", "okt", "noy", "dek"],
  },
  ru: {
    months: ["январь", "февраль", "март", "апрель", "май", "июнь", "июль",
      "август", "сентябрь", "октябрь", "ноябрь", "декабрь"],
    shortMonths: ["янв", "фев", "мар", "апр", "май", "июн", "июл",
      "авг", "сен", "окт", "ноя", "дек"],
  },
};

for (const [name, format] of Object.entries(FORMATS)) {
  Plotly.register({ moduleType: "locale", name, dictionary: {}, format });
}

// Sana o'qi: yozuvlar ko'rinayotgan davrga qarab o'zi almashadi.
//   uzoq davr -> yillar, kattalashtirilganda -> oylar, yana -> kunlar.
// "\n" dan keyingi yil faqat yil almashgan joyda (va birinchi belgida)
// yoziladi, shuning uchun qaysi yil ekani doim ko'rinib turadi.
// Yozuvlar orasidagi mayda chiziqchalar (minor) oraliq oylarni bildiradi.
const MONTH_AXIS = {
  tickangle: 0,
  tickfont: { size: 13 },
  ticks: "outside",
  ticklen: 7,
  tickformatstops: [
    { dtickrange: [null, 86400000 - 1], value: "%H:%M\n%-d-%b %Y" },
    { dtickrange: [86400000, 1209600000], value: "%-d-%b\n%Y" },
    { dtickrange: ["M1", "M11"], value: "%b\n%Y" },
    { dtickrange: ["M12", null], value: "%Y" },
  ],
  minor: { ticks: "outside", ticklen: 4, showgrid: true, gridcolor: "#F1F3F5" },
  // Sichqoncha ustiga borganda aniq kun: "5-may 2024"
  hoverformat: "%-d-%b %Y",
};

// Yozuvlar soni ekran kengligiga moslanadi (telefonda ustma-ust tushmasin)
export function monthAxis() {
  const nticks = Math.floor((window.innerWidth - 120) / 48);
  return { ...MONTH_AXIS, nticks: Math.max(4, Math.min(24, nticks)) };
}
