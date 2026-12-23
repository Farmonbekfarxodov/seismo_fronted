import { memo, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import Plotly from "plotly.js-dist-min";
import createPlotlyComponent from "react-plotly.js/factory";
import { apiClient } from "../api/client";
import LazyRender from "../components/LazyRender";
import { useLanguage } from "../i18n/LanguageContext";
import { formatParam, paramAxisLabel, paramUnit, wellLabel } from "../utils/chemFormat";
import { BAND_SIGMA, rollingBand } from "../utils/rollingBand";
import { fitSaturation } from "../utils/saturationFit";
import { smoothCurve, spreadLabels } from "../utils/smoothCurve";

const Plot = createPlotlyComponent(Plotly);

// Laboratoriya tasdiqlagan 3 ta kategoriya. Backend'dagi param_groups'dan
// farqi: C2H6 bu yerda gazlar qatorida.
const CATEGORIES = [
  { id: "gas", title: "Gazlar", params: ["He", "H2", "O2", "N2", "CH4", "CO2", "C2H6"] },
  { id: "water", title: "Suv kimyosi", params: ["pH", "Eh", "HCO3", "Cl2", "F"] },
  { id: "physical", title: "Fizik parametrlar", params: ["T0", "Q", "P", "EOCC"] },
];

// 0 qiymati "o'lchanmagan" yoki haqiqiy 0 ekani hali hal qilinmagan.
// Sahifa ochilgandagi holatni almashtirish uchun shu qiymatning o'zi yetarli.
const SHOW_ZEROS_BY_DEFAULT = false;

// Ikki o'lchov orasi bundan uzoq bo'lsa, chiziq uziladi: aks holda ma'lumot
// yo'q yillar to'g'ri chiziq bo'lib, o'lchangandek ko'rinadi.
const MAX_GAP_DAYS = 60;
const DAY_MS = 86_400_000;

// Umumiy grafikda rang — parametrning kategoriya ichidagi o'rni, chiziq turi —
// kategoriya. 16 ta alohida rangni ko'z ajrata olmaydi, juftlik esa takrorlanmaydi.
const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
const CATEGORY_DASH = { gas: "solid", water: "dash", physical: "dot" };
const PARAM_STYLE = Object.fromEntries(
  CATEGORIES.flatMap((c) =>
    c.params.map((p, i) => [p, { color: SERIES_COLORS[i], dash: CATEGORY_DASH[c.id] }])
  )
);

// Qatorma-qator ko'rinishda har parametr nomi yonida yozilgan, rang faqat
// kategoriyani bildiradi. Qizil me'yordan chiqqan kunlar uchun band.
const CATEGORY_COLORS = { gas: "#257de0", water: "#008a17", physical: "#6a4ce2" };
const OUTSIDE_COLOR = "#c22f30";
const BAND_COLOR = "#dfe3e8";
const VIEWS = [
  { id: "separate", title: "Alohida grafiklar" },
  { id: "lanes", title: "Qatorma-qator" },
  { id: "combined", title: "Bitta grafikda" },
  { id: "curves", title: "Silliq chiziqlar" },
  { id: "scheme", title: "Sxema (kitobdagidek)" },
];

const SERIES_COLOR_OF = Object.fromEntries(
  Object.entries(PARAM_STYLE).map(([p, style]) => [p, style.color])
);

// Umumiy grafikda ko'p yillik kunlik chiziqlar bir-birini yopib qo'yadi, shuning
// uchun uzoq davr oylik yoki haftalik medianaga keltiriladi; 1 yilgacha — kunlik.
const STEPS = {
  day: { maxGap: MAX_GAP_DAYS, note: "har bir nuqta — kunlik qiymat" },
  week: { maxGap: MAX_GAP_DAYS, note: "har bir nuqta — haftalik mediana" },
  month: { maxGap: 65, note: "har bir nuqta — oylik mediana" },
};

// Umumiy hover oynasiga har chiziqning ENG YAQIN nuqtasi tushadi, u boshqa kunniki
// bo'lishi mumkin. Shuning uchun uzoq nuqtalar olinmaydi va har qiymat yonida
// uning o'z sanasi yoziladi.
const HOVER_DISTANCE = 10;
const HOVER_OWN_DATE = ' <span style="color:#6c757d">%{x|%Y-%m-%d}</span>';

async function fetchOptions() {
  const { data } = await apiClient.get("/seismos/api/options/");
  return data;
}

// "GGS tahlili" bilan bir xil tanlov: Mb >= 4, M/lgR >= 2.5
async function fetchWellEarthquakes(key, signal) {
  const { data } = await apiClient.post(
    "/seismos/api/series/",
    { selected_keys: [key], selected_params: ["pH"], min_mag: 4, min_mlgr: 2.5 },
    { signal }
  );
  return data.map.earthquakes;
}

async function fetchWellSeries(key, signal) {
  const { data } = await apiClient.get("/seismos/api/well-series/", { params: { key }, signal });
  return data;
}

const safeFileName = (name) => name.replace(/[\\/:*?"<>|\s]+/g, "_");

function prepareSeries(raw, { start, end, showZeros }) {
  const points = [];
  let hiddenZeros = 0;
  raw.dates.forEach((date, i) => {
    if ((start && date < start) || (end && date > end)) return;
    if (raw.values[i] === 0 && !showZeros) {
      hiddenZeros += 1;
      return;
    }
    points.push({ date, value: raw.values[i] });
  });

  return { ...toLine(points, MAX_GAP_DAYS), points, count: points.length, hiddenZeros };
}

// Nuqtalarni chiziqqa aylantiradi: maxGap kundan uzoq bo'shliqda chiziq uziladi
function toLine(points, maxGap) {
  const farApart = (a, b) =>
    !a || !b || Date.parse(b.date) - Date.parse(a.date) > maxGap * DAY_MS;

  const x = [], y = [];
  // Ikki tomoni ham uzilgan nuqta chiziqda ko'rinmaydi — alohida belgilanadi
  const isolated = { x: [], y: [] };
  points.forEach((p, i) => {
    const gapBefore = farApart(points[i - 1], p);
    if (i > 0 && gapBefore) {
      x.push(p.date);
      y.push(null);
    }
    x.push(p.date);
    y.push(p.value);
    if (gapBefore && farApart(p, points[i + 1])) {
      isolated.x.push(p.date);
      isolated.y.push(p.value);
    }
  });
  return { x, y, isolated };
}

function pickStep(xRange) {
  const years = (Date.parse(xRange[1]) - Date.parse(xRange[0])) / (365 * DAY_MS);
  if (years > 5) return "month";
  return years > 1.1 ? "week" : "day";
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Davr o'rtasi sana sifatida olinadi: hamma parametrda bir xil sana chiqadi
// va kursor turgan joyda ularning qiymatlari birga o'qiladi
function aggregate(points, step) {
  if (step === "day") return points;
  const bins = new Map();
  for (const { date, value } of points) {
    let bin = `${date.slice(0, 7)}-15`;
    if (step === "week") {
      const ms = Date.parse(date);
      const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
      bin = new Date(ms + (3 - sinceMonday) * DAY_MS).toISOString().slice(0, 10);
    }
    if (!bins.has(bin)) bins.set(bin, []);
    bins.get(bin).push(value);
  }
  return [...bins].map(([date, values]) => ({ date, value: median(values) }));
}

export default function WellCharts() {
  const { t } = useLanguage();
  // Tanlangan skvajina manzilda turadi: F5 dan keyin ham saqlanadi
  const [searchParams, setSearchParams] = useSearchParams();
  const wellKey = searchParams.get("well") || "";

  const view = VIEWS.find((v) => v.id === searchParams.get("view"))?.id ?? "separate";

  const isCurveView = view === "curves" || view === "scheme";

  function updateParam(name, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    setSearchParams(next);
  }

  const [category, setCategory] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [showZeros, setShowZeros] = useState(SHOW_ZEROS_BY_DEFAULT);

  const options = useQuery({ queryKey: ["seismos-options"], queryFn: fetchOptions });
  const well = useQuery({
    queryKey: ["well-series", wellKey],
    queryFn: ({ signal }) => fetchWellSeries(wellKey, signal),
    enabled: Boolean(wellKey),
  });

  const prepared = useMemo(() => {
    const out = {};
    for (const [param, raw] of Object.entries(well.data?.series ?? {})) {
      out[param] = prepareSeries(raw, { start, end, showZeros });
    }
    return out;
  }, [well.data, start, end, showZeros]);

  // Hamma grafikda bir xil vaqt o'qi — parametrlarni solishtirish oson bo'ladi
  const xRange = useMemo(() => {
    let min = null, max = null;
    for (const { x } of Object.values(prepared)) {
      if (!x.length) continue;
      if (min === null || x[0] < min) min = x[0];
      if (max === null || x[x.length - 1] > max) max = x[x.length - 1];
    }
    if (min === null) return null;
    const pad = Math.max(DAY_MS, (Date.parse(max) - Date.parse(min)) * 0.01);
    return [
      new Date(Date.parse(min) - pad).toISOString().slice(0, 10),
      new Date(Date.parse(max) + pad).toISOString().slice(0, 10),
    ];
  }, [prepared]);

  const visible = CATEGORIES.filter((c) => category === "all" || c.id === category);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold">{t("Quduq grafiklari")}</h1>
        <p className="text-sm text-muted mt-1">
          {t("Bitta skvajinaning gaz, suv kimyosi va fizik parametrlari")}
        </p>
      </div>

      {options.isLoading && <p className="text-sm text-muted">{t("Yuklanmoqda...")}</p>}
      {options.isError && (
        <p className="text-sm text-danger">{t("Boshlang'ich ma'lumotlarni yuklab bo'lmadi.")}</p>
      )}

      {options.data && (
        <div className="card p-4 mb-6 flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-72">
            <label className="label" htmlFor="wc-well">{t("Skvajina")}</label>
            <select id="wc-well" className="input-field" value={wellKey}
              onChange={(e) => updateParam("well", e.target.value)}>
              <option value="">{t("Skvajinani tanlang")}</option>
              {options.data.wells.map((w) => (
                <option key={w} value={w}>{wellLabel(w)}</option>
              ))}
            </select>
          </div>
          <ButtonGroup label={t("Ko'rinish")} value={view}
            onChange={(id) => updateParam("view", id === "separate" ? "" : id)}
            items={VIEWS} />
          <ButtonGroup label={t("Kategoriya")} value={category} onChange={setCategory}
            items={[{ id: "all", title: "Hammasi" }, ...CATEGORIES]} />
          {/* Silliq chiziqlar va sxema davrni o'zi tanlaydi (zilzila yoki sana) */}
          {!isCurveView && (
            <>
              <div>
                <label className="label" htmlFor="wc-start">{t("Boshlanish")}</label>
                <input id="wc-start" type="date" className="input-field" value={start}
                  max={end || undefined} onChange={(e) => setStart(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="wc-end">{t("Tugash")}</label>
                <input id="wc-end" type="date" className="input-field" value={end}
                  min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
              </div>
              {(start || end) && (
                <button type="button" className="btn-secondary text-sm"
                  onClick={() => { setStart(""); setEnd(""); }}>
                  {t("Butun davr")}
                </button>
              )}
            </>
          )}
          <label className="flex items-center gap-2 text-sm py-2 cursor-pointer">
            <input type="checkbox" className="accent-teal shrink-0"
              checked={showZeros} onChange={(e) => setShowZeros(e.target.checked)} />
            {t("0 qiymatlarni ko'rsatish")}
          </label>
        </div>
      )}

      {wellKey && well.isLoading && (
        <p className="text-sm text-muted">{t("Ma'lumot yuklanmoqda...")}</p>
      )}
      {wellKey && well.isError && (
        <div className="card text-sm">
          <p className="text-danger mb-3">
            {well.error?.response?.data?.error || t("Grafiklarni yuklab bo'lmadi.")}
          </p>
          <button className="btn-secondary" onClick={() => well.refetch()}>{t("Qayta urinish")}</button>
        </div>
      )}

      {wellKey && well.data && (
        <div className="space-y-8">
          {well.data.failed.length > 0 && (
            <p className="text-sm text-danger">
              {t("Bazadan o'qib bo'lmadi: {params}", {
                params: well.data.failed.map(formatParam).join(", "),
              })}
            </p>
          )}
          {view === "lanes" && (
            <LaneChart categories={visible} rawSeries={well.data.series} prepared={prepared}
              showZeros={showZeros} xRange={xRange} fileName={wellKey} />
          )}
          {view === "combined" && (
            <CombinedChart categories={visible} prepared={prepared} xRange={xRange}
              fileName={wellKey} />
          )}
          {isCurveView && (
            <CurvesChart key={wellKey} wellKey={wellKey} method={view} categories={visible}
              wells={options.data?.wells ?? []} wellCoords={options.data?.well_coords ?? {}}
              rawSeries={well.data.series} showZeros={showZeros} />
          )}
          {view === "separate" && visible.map((c) => {
            const withData = c.params.filter((p) => prepared[p]?.count > 0);
            const empty = c.params.filter(
              (p) => !withData.includes(p) && !well.data.failed.includes(p)
            );
            return (
              <section key={c.id}>
                <h2 className="text-lg mb-3">{t(c.title)}</h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {withData.map((p) => (
                    <LazyRender key={`${wellKey}-${p}`} height={300}>
                      <ParamChart param={p} series={prepared[p]} xRange={xRange}
                        fileName={`${wellKey}_${p}`} />
                    </LazyRender>
                  ))}
                </div>
                {empty.length > 0 && (
                  <p className="text-sm text-muted mt-2">
                    {t("Ma'lumot yo'q: {params}", { params: empty.map(formatParam).join(", ") })}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ButtonGroup({ label, items, value, onChange }) {
  const { t } = useLanguage();
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it) => (
          <button key={it.id} type="button" onClick={() => onChange(it.id)}
            aria-pressed={value === it.id}
            className={`text-sm px-3 py-2 rounded-md border transition-colors ${
              value === it.id
                ? "border-teal text-teal bg-teal/10"
                : "border-border text-muted hover:text-ink-100"
            }`}>
            {t(it.title)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* Hamma parametr bitta grafikda. Birliklar va kattaliklar har xil (He 0.001 %,
   N₂ 80 %, Eh 200 mV), shuning uchun har bir chiziq o'zining ko'rsatilayotgan
   davrdagi eng kichik (0%) va eng katta (100%) qiymati orasida chiziladi.
   Haqiqiy qiymat birligi bilan kursor ostida chiqadi. */
function CombinedChart({ categories, prepared, xRange, fileName }) {
  const { t } = useLanguage();
  const [hidden, setHidden] = useState([]);
  // Tugmasi ustida kursor turgan parametr: qolgan chiziqlar xiralashadi
  const [focused, setFocused] = useState(null);
  // Bitta kategoriyada ranglar takrorlanmaydi — punktir kerak emas
  const dashOf = (p) => (categories.length > 1 ? PARAM_STYLE[p].dash : "solid");

  const params = categories.flatMap((c) => c.params).filter((p) => prepared[p]?.count > 0);
  const paramsId = params.join(",");
  const step = xRange ? pickStep(xRange) : "day";

  const lines = useMemo(() => {
    const out = {};
    for (const p of paramsId ? paramsId.split(",") : []) {
      const points = aggregate(prepared[p].points, step);
      let min = Infinity, max = -Infinity;
      for (const { value } of points) {
        if (value < min) min = value;
        if (value > max) max = value;
      }
      const scale = (v) =>
        v === null ? null : max === min ? 50 : ((v - min) / (max - min)) * 100;
      const line = toLine(points, STEPS[step].maxGap);
      out[p] = { x: line.x, real: line.y, y: line.y.map(scale),
        isolated: { x: line.isolated.x, y: line.isolated.y.map(scale) } };
    }
    return out;
  }, [prepared, paramsId, step]);

  if (params.length === 0) {
    return <p className="text-sm text-muted">{t("Tanlangan davrda ma'lumot yo'q")}</p>;
  }

  const empty = categories.flatMap((c) => c.params).filter((p) => !params.includes(p));
  const shown = params.filter((p) => !hidden.includes(p));
  const data = shown.flatMap((p) => {
    const { color } = PARAM_STYLE[p];
    const dash = dashOf(p);
    const opacity = focused && focused !== p && shown.includes(focused) ? 0.12 : 1;
    const unit = paramUnit(p);
    return [
      {
        x: lines[p].x, y: lines[p].y, customdata: lines[p].real,
        type: "scatter", mode: "lines", name: formatParam(p), connectgaps: false, opacity,
        line: { color, dash, width: 1.6 },
        hovertemplate: `<b>%{customdata:.5~g}</b>${unit ? ` ${unit}` : ""}${HOVER_OWN_DATE}`,
      },
      {
        ...lines[p].isolated, type: "scatter", mode: "markers", opacity,
        marker: { color, size: 5 }, hoverinfo: "skip",
      },
    ];
  });

  return (
    <div className="card p-4 min-w-0">
      <p className="text-sm text-muted mb-3">
        {t("Har bir chiziq o'z shkalasida: 0% — shu davrdagi eng kichik, 100% — eng katta qiymati. Haqiqiy qiymatlar kursor ostida chiqadi.")}{" "}
        {t("Bu davrda {note}.", { note: t(STEPS[step].note) })}
      </p>

      <div className="space-y-1.5 mb-2">
        {categories.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted w-32 shrink-0">{t(c.title)}</span>
            {c.params.filter((p) => params.includes(p)).map((p) => {
              const on = !hidden.includes(p);
              return (
                <button key={p} type="button" aria-pressed={on}
                  onMouseEnter={() => setFocused(p)} onMouseLeave={() => setFocused(null)}
                  onClick={() => setHidden((prev) =>
                    on ? [...prev, p] : prev.filter((x) => x !== p))}
                  className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-md border border-border ${
                    on ? "text-ink-100" : "text-muted line-through opacity-60"
                  }`}>
                  <svg width="22" height="6" aria-hidden="true">
                    <line x1="0" y1="3" x2="22" y2="3" strokeWidth="2.5"
                      stroke={PARAM_STYLE[p].color}
                      strokeDasharray={{ solid: undefined, dash: "6 3", dot: "2 2" }[dashOf(p)]} />
                  </svg>
                  {formatParam(p)}
                </button>
              );
            })}
          </div>
        ))}
        <button type="button" className="text-xs text-teal hover:underline"
          onClick={() => setHidden(shown.length ? params : [])}>
          {shown.length ? t("Hammasini yashirish") : t("Hammasini ko'rsatish")}
        </button>
      </div>

      <Plot data={data}
        layout={{
          height: 560,
          margin: { l: 55, r: 12, t: 8, b: 36 },
          showlegend: false,
          xaxis: { type: "date", range: xRange, gridcolor: "#EEF0F2", hoverformat: "%Y-%m-%d" },
          yaxis: { range: [-3, 103], ticksuffix: "%", gridcolor: "#EEF0F2", zeroline: false },
          plot_bgcolor: "#FFFFFF", paper_bgcolor: "#FFFFFF",
          font: { size: 11, color: "#212529" },
          hovermode: "x unified", hoverdistance: HOVER_DISTANCE,
        }}
        config={{
          responsive: true, displaylogo: false,
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          toImageButtonOptions: { filename: safeFileName(fileName), scale: 2 },
        }}
        style={{ width: "100%" }} useResizeHandler />
      {empty.length > 0 && (
        <p className="text-sm text-muted mt-2">
          {t("Ma'lumot yo'q: {params}", { params: empty.map(formatParam).join(", ") })}
        </p>
      )}
    </div>
  );
}

/* Qatorma-qator: bitta vaqt o'qi, har bir parametr o'z yo'lagida va haqiqiy
   birligida. Kulrang fon — me'yor yo'lagi (utils/rollingBand.js). */
const LANE_HEIGHT = 92;
const LANE_GAP = 14;
const LANE_MARGIN = { t: 12, b: 36 };

const LaneChart = memo(function LaneChart({
  categories, rawSeries, prepared, showZeros, xRange, fileName,
}) {
  const { t } = useLanguage();
  const [showBand, setShowBand] = useState(true);

  const allParams = categories.flatMap((c) => c.params);
  const lanes = categories.flatMap((c) =>
    c.params.filter((p) => prepared[p]?.count > 0).map((p) => ({ param: p, category: c.id }))
  );
  const lanesId = lanes.map((l) => l.param).join(",");
  const empty = allParams.filter((p) => !lanes.some((l) => l.param === p));

  // Me'yor butun tarix bo'yicha hisoblanadi: sana oralig'i tanlansa ham,
  // oraliq boshidagi kunlar undan oldingi yil bilan solishtiriladi
  const bands = useMemo(() => {
    const out = {};
    for (const p of lanesId ? lanesId.split(",") : []) {
      const { points } = prepareSeries(rawSeries[p], { showZeros });
      const band = rollingBand(points);
      out[p] = new Map(points.map((pt, i) => [pt.date, band[i]]));
    }
    return out;
  }, [rawSeries, lanesId, showZeros]);

  const { data, layout, outsideCount } = useMemo(() => {
    const data = [];
    const annotations = [];
    const axes = {};
    let outsideCount = 0;
    const plotHeight = lanes.length * LANE_HEIGHT + (lanes.length - 1) * LANE_GAP;

    lanes.forEach(({ param, category }, i) => {
      const suffix = i === 0 ? "" : i + 1;
      const yaxis = `y${suffix}`;
      const color = CATEGORY_COLORS[category];
      const unit = paramUnit(param);
      const s = prepared[param];
      const band = bands[param];
      const top = 1 - (i * (LANE_HEIGHT + LANE_GAP)) / plotHeight;
      const domain = [Math.max(0, top - LANE_HEIGHT / plotHeight), top];
      axes[`yaxis${suffix}`] = {
        domain, nticks: 4, gridcolor: "#EEF0F2", zeroline: false, exponentformat: "none",
      };
      annotations.push({
        text: `<b>${formatParam(param)}</b>${unit ? `<br>${unit}` : ""}`,
        xref: "paper", x: 0, xanchor: "right", xshift: -58, align: "right",
        yref: "paper", y: (domain[0] + domain[1]) / 2, yanchor: "middle",
        showarrow: false, font: { size: 12, color: "#212529" },
      });

      if (showBand) data.push({ ...bandShape(s, band), ...laneBase(yaxis),
        mode: "lines", fill: "toself", fillcolor: BAND_COLOR, line: { width: 0 }, hoverinfo: "skip" });
      data.push({
        ...laneBase(yaxis), x: s.x, y: s.y, mode: "lines", name: formatParam(param),
        connectgaps: false, line: { color, width: 1.2 },
        text: s.x.map((date) => {
          const b = showBand && band.get(date);
          return b ? ` (${t("me'yor")} ${shortNumber(b.lower)} … ${shortNumber(b.upper)})` : "";
        }),
        hovertemplate: `<b>%{y}</b>${unit ? ` ${unit}` : ""}%{text}${HOVER_OWN_DATE}`,
      });
      data.push({
        ...laneBase(yaxis), ...s.isolated, mode: "markers",
        marker: { color, size: 4 }, hoverinfo: "skip",
      });
      if (showBand) {
        const outside = s.points.filter((pt) => band.get(pt.date)?.outside);
        outsideCount += outside.length;
        data.push({
          ...laneBase(yaxis), x: outside.map((pt) => pt.date), y: outside.map((pt) => pt.value),
          mode: "markers", marker: { color: OUTSIDE_COLOR, size: 4 }, hoverinfo: "skip",
        });
      }
    });

    return {
      data,
      outsideCount,
      layout: {
        ...axes,
        height: plotHeight + LANE_MARGIN.t + LANE_MARGIN.b,
        margin: { l: 118, r: 12, ...LANE_MARGIN },
        showlegend: false, annotations,
        xaxis: {
          type: "date", range: xRange, gridcolor: "#EEF0F2", hoverformat: "%Y-%m-%d",
          anchor: lanes.length > 1 ? `y${lanes.length}` : "y",
        },
        plot_bgcolor: "#FFFFFF", paper_bgcolor: "#FFFFFF",
        font: { size: 11, color: "#212529" },
        // Kursor bitta yo'lakda tursa ham, hamma parametr qiymati chiqadi
        hovermode: "x unified", hoverdistance: HOVER_DISTANCE, hoversubplots: "axis",
      },
    };
    // lanes har renderda yangi massiv — uning mazmunini lanesId bildiradi
  }, [lanesId, prepared, bands, showBand, xRange, t]);

  if (lanes.length === 0) {
    return <p className="text-sm text-muted">{t("Tanlangan davrda ma'lumot yo'q")}</p>;
  }

  return (
    <div className="card p-4 min-w-0">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted mb-2">
        <label className="flex items-center gap-2 text-sm text-ink-100 cursor-pointer">
          <input type="checkbox" className="accent-teal shrink-0"
            checked={showBand} onChange={(e) => setShowBand(e.target.checked)} />
          {t("Me'yor yo'lagi")}
        </label>
        {categories.map((c) => (
          <span key={c.id} className="inline-flex items-center gap-1.5">
            <span className="w-5 h-0.5" style={{ background: CATEGORY_COLORS[c.id] }} />
            {t(c.title)}
          </span>
        ))}
        {showBand && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 h-3" style={{ background: BAND_COLOR }} />
              {t("oldingi 1 yil o'rtachasi ± {k}σ", { k: BAND_SIGMA })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: OUTSIDE_COLOR }} />
              {t("me'yordan chiqqan o'lchov ({count})", { count: outsideCount })}
            </span>
          </>
        )}
      </div>
      <Plot data={data} layout={layout}
        config={{
          responsive: true, displaylogo: false,
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          toImageButtonOptions: { filename: safeFileName(fileName), scale: 2 },
        }}
        style={{ width: "100%" }} useResizeHandler />
      {empty.length > 0 && (
        <p className="text-sm text-muted mt-2">
          {t("Ma'lumot yo'q: {params}", { params: empty.map(formatParam).join(", ") })}
        </p>
      )}
    </div>
  );
});

const laneBase = (yaxis) => ({ type: "scatter", xaxis: "x", yaxis });

const shortNumber = (v) => String(Number(v.toPrecision(4)));

// Yo'lakni ko'pburchaklarga aylantiradi: ma'lumot uzilgan yoki me'yor
// hisoblanmagan joyda yangi ko'pburchak boshlanadi
function bandShape(series, band) {
  const x = [], y = [];
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      for (const r of run) { x.push(r.date); y.push(r.upper); }
      for (const r of [...run].reverse()) { x.push(r.date); y.push(r.lower); }
      x.push(null);
      y.push(null);
    }
    run = [];
  };
  series.x.forEach((date, i) => {
    const b = series.y[i] === null ? null : band.get(date);
    if (b) run.push({ date, ...b });
    else flush();
  });
  flush();
  return { x, y };
}

/* Zilzila (yoki tanlangan sana) oldidagi qisqa davr, hamma element bitta
   maydonda, nomi chiziq oxirida — gidrogeokimyoviy darakchilar adabiyotidagi
   "min. kons. – max. kons." grafigi uslubida. Ikki usul bor:
     curves — chiziq o'lchovlarga ergashadi (utils/smoothCurve.js);
     scheme — kitobdagidek, formula bo'yicha faqat o'sadi yoki faqat pasayadi
              (utils/saturationFit.js), R² formulaning mosligini ko'rsatadi.
   Ikkalasida sana, davr va quduqlar umumiy: almashtirib solishtirish mumkin. */
const CURVE_WINDOWS = [16, 30, 60, 90];
const CURVE_MIN_POINTS = 4;
const CURVE_STEPS = 120;
const CURVE_PLOT_HEIGHT = 430;
const CURVE_LABEL_PX = 17;
const CURVE_MAX_WELLS = 3;
// Shundan past bo'lsa, formula o'lchovlarga yomon mos — chiziq punktir
const WEAK_R2 = 0.5;

// Sxemada punktir "yomon moslik"ni bildiradi, shuning uchun kategoriyani chiziq
// turi bilan ajratib bo'lmaydi: har elementning o'z rangi bor. pH, HCO3, Eh va
// Cl kitobdagi rangda.
const SCHEME_COLORS = {
  pH: "#ff0000", HCO3: "#009900", Eh: "#000088", Cl2: "#00bcd4", F: "#8e44ad",
  He: "#e67e22", H2: "#f06292", O2: "#2980b9", N2: "#7f6000", CH4: "#16a085",
  CO2: "#444444", C2H6: "#b39ddb", T0: "#a0522d", Q: "#5c6bc0", P: "#9e9d24", EOCC: "#aaaaaa",
};

const allPoints = (rawSeries, showZeros) =>
  Object.fromEntries(Object.entries(rawSeries).map(
    ([param, raw]) => [param, prepareSeries(raw, { showZeros }).points]
  ));

// Bitta quduqning tanlangan davrdagi chiziqlari
function buildCurves({ points, categories, windowStart, anchor, days, method, showDots }) {
  const list = [], few = [], flat = [];
  for (const { param, category } of categories.flatMap(
    (c) => c.params.map((p) => ({ param: p, category: c.id }))
  )) {
    const all = points[param] ?? [];
    const from = all.findIndex((p) => p.date >= windowStart);
    const inside = all.filter((p) => p.date >= windowStart && p.date <= anchor);
    if (inside.length < CURVE_MIN_POINTS) {
      few.push(param);
      continue;
    }
    const times = inside.map((p) => (Date.parse(p.date) - Date.parse(windowStart)) / DAY_MS);
    const values = inside.map((p) => p.value);
    const min = Math.min(...values), max = Math.max(...values);
    const span = times[times.length - 1] - times[0];
    const grid = Array.from({ length: CURVE_STEPS + 1 },
      (_, i) => times[0] + (span * i) / CURVE_STEPS);

    let fit, r2 = null;
    if (method === "scheme") {
      const model = fitSaturation(times, values);
      if (!model) {
        flat.push(param);
        continue;
      }
      fit = grid.map(model.at);
      r2 = model.r2;
    } else {
      // Chetlarda moslangan chiziq o'lchangan oraliqdan chiqib ketishi mumkin
      fit = smoothCurve(times, values, grid, days / 5, days / 5)
        .map((v) => (v === null ? null : Math.min(max, Math.max(min, v))));
    }

    // Davr boshidagi me'yor: o'zgarish odatdagi tebranishga nisbatan qancha
    const band = rollingBand(all.slice(0, from + 1))[from];
    const sd = band ? (band.upper - band.lower) / (2 * BAND_SIGMA) : 0;
    const start = fit[0], end = fit[CURVE_STEPS];
    list.push({
      param, category, times, values, min, max, grid, fit, r2, start, end,
      dates: inside.map((p) => p.date),
      changeSigma: sd > 0 ? (end - start) / sd : null,
    });
  }

  if (method === "scheme" && !showDots) {
    // Kitobdagidek: nisbiy o'zgarishi kattaroq element balandroq turadi
    const relative = (c) =>
      Math.abs(c.end - c.start) /
      (Math.abs(c.values.reduce((s, v) => s + v, 0) / c.values.length) || 1);
    list.sort((a, b) => relative(b) - relative(a));
    list.forEach((c, k) => {
      const height = 100 * (1 - (0.65 * k) / Math.max(1, list.length - 1));
      const low = Math.min(c.start, c.end), change = Math.abs(c.end - c.start);
      c.scale = (v) => (height * (v - low)) / change;
    });
  } else {
    for (const c of list) {
      c.scale = (v) => (c.max === c.min ? 50 : ((v - c.min) / (c.max - c.min)) * 100);
    }
  }
  for (const c of list) c.y = c.fit.map((v) => (v === null ? null : c.scale(v)));
  return { list, few, flat };
}

function CurvesChart({ wellKey, wells, wellCoords, categories, rawSeries, showZeros, method }) {
  const { t } = useLanguage();
  const [days, setDays] = useState(CURVE_WINDOWS[0]);
  const [pickedDate, setPickedDate] = useState("");
  const [extraWells, setExtraWells] = useState([]);
  // Sxema kitobdagidek nuqtasiz ochiladi
  const [dots, setDots] = useState({ curves: true, scheme: false });
  const showDots = dots[method];

  const quakes = useQuery({
    queryKey: ["well-earthquakes", wellKey],
    queryFn: ({ signal }) => fetchWellEarthquakes(wellKey, signal),
    staleTime: Infinity,
  });
  const extras = useQueries({
    queries: extraWells.map((key) => ({
      queryKey: ["well-series", key],
      queryFn: ({ signal }) => fetchWellSeries(key, signal),
    })),
    combine: (results) => ({
      series: results.map((r) => r.data?.series),
      loading: results.some((r) => r.isLoading),
      failed: results.map((r) => r.isError),
    }),
  });

  const points = useMemo(() => allPoints(rawSeries, showZeros), [rawSeries, showZeros]);

  const measuredDays = useMemo(
    () => new Set(Object.values(points).flatMap((list) => list.map((p) => p.date))),
    [points]
  );

  // Oldidagi davrda o'lchovi bor zilzilalargina taklif qilinadi
  const events = useMemo(() => {
    const byDate = new Map();
    for (const eq of quakes.data ?? []) {
      const date = eq.datetime.slice(0, 10);
      let measured = 0;
      for (let d = 0; d <= days; d += 1) {
        if (measuredDays.has(shiftDate(date, -d))) measured += 1;
      }
      if (measured < CURVE_MIN_POINTS) continue;
      // Bir kunda bir nechta zilzila bo'lsa, eng kuchlisi qoladi
      const same = byDate.get(date);
      if (!same || eq.mb > same.mb) byDate.set(date, { ...eq, date });
    }
    return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [quakes.data, measuredDays, days]);

  const lastMeasured = useMemo(
    () => [...measuredDays].reduce((max, d) => (d > max ? d : max), ""),
    [measuredDays]
  );
  const anchor = pickedDate || events[0]?.date || lastMeasured;
  const event = events.find((e) => e.date === anchor);
  const windowStart = anchor && shiftDate(anchor, -days);

  const panels = useMemo(() => {
    const options = { categories, windowStart, anchor, days, method, showDots };
    const out = [{ key: wellKey, ...buildCurves({ points, ...options }) }];
    extraWells.forEach((key, i) => {
      if (!extras.series[i]) return;
      out.push({
        key, ...buildCurves({ points: allPoints(extras.series[i], showZeros), ...options }),
      });
    });
    return out;
  }, [wellKey, points, categories, windowStart, anchor, days, method, showDots,
    extraWells, extras.series, showZeros]);

  const { data, layout } = useMemo(() => {
    const scheme = method === "scheme";
    const many = categories.length > 1;
    const colorOf = (p) => (scheme ? SCHEME_COLORS : SERIES_COLOR_OF)[p];
    const data = [], annotations = [], shapes = [], axes = {};
    const gap = 0.11;
    const width = (1 - gap * (panels.length - 1)) / panels.length;

    panels.forEach((panel, n) => {
      const suffix = n === 0 ? "" : n + 1;
      const xref = `x${suffix}`, yref = `y${suffix}`;
      const domain = [n * (width + gap), n * (width + gap) + width];
      axes[`xaxis${suffix}`] = {
        domain, anchor: yref, range: [0, days * 1.03],
        dtick: { 16: 2, 30: 5, 60: 10, 90: 15 }[days] * (panels.length > 2 ? 2 : 1),
        griddash: "dash", gridcolor: "#ced4da", zeroline: false,
        showline: true, linecolor: "#212529", linewidth: 1.5,
        title: {
          text: `${t("t, kun")}<br><b>${wellLabel(panel.key)}</b>${
            event ? ` · R=${distanceTo(event, panel.key, wellKey, wellCoords)}` : ""}`,
        },
      };
      axes[`yaxis${suffix}`] = {
        anchor: xref, range: [-4, 106], tickvals: [0, 100], ticktext: [t("min."), t("max.")],
        showgrid: false, zeroline: false,
        showline: true, linecolor: "#212529", linewidth: 1.5,
      };
      if (panel.list.length === 0) {
        // Izsiz maydonni Plotly umuman chizmaydi, bo'sh iz o'qlarni ushlab turadi
        data.push({ type: "scatter", x: [null], y: [null], xaxis: xref, yaxis: yref });
        annotations.push({
          xref: `${xref} domain`, yref: `${yref} domain`, x: 0.5, y: 0.5, showarrow: false,
          text: t("Bu davrda o'lchov kam"), font: { size: 13, color: "#6c757d" },
        });
      }

      // Nomlar o'lchov tugagan joyda turadi, davr oxirida emas
      const labelX = Math.max(0, ...panel.list.map((c) => c.grid[CURVE_STEPS])) + days * 0.022;
      const labelY = spreadLabels(
        panel.list.map((c) => c.y[CURVE_STEPS]),
        (CURVE_LABEL_PX / CURVE_PLOT_HEIGHT) * 110, -2, 104
      );
      panel.list.forEach((c, i) => {
        const color = colorOf(c.param);
        const unit = paramUnit(c.param) ? ` ${paramUnit(c.param)}` : "";
        const base = { type: "scatter", name: formatParam(c.param), xaxis: xref, yaxis: yref };
        const dash = scheme
          ? (c.r2 < WEAK_R2 ? "dash" : "solid")
          : (many ? PARAM_STYLE[c.param].dash : "solid");
        data.push({
          ...base, mode: "lines", x: c.grid, y: c.y, connectgaps: false,
          line: { color, width: 3, dash },
          ...(scheme && !showDots
            ? { hovertemplate: `<b>${formatParam(c.param)}</b>: ${shortNumber(c.start)} → ${
              shortNumber(c.end)}${unit}<br>R² = ${c.r2.toFixed(2)}<extra></extra>` }
            : { hoverinfo: "skip" }),
        });
        // Sxemaning o'z shkalasida nuqtalarning o'rni yo'q, qiymat chiziqdan o'qiladi
        if (!scheme || showDots) {
          data.push({
            ...base, mode: "markers", x: c.times, y: c.values.map(c.scale),
            customdata: c.values, text: c.dates,
            // Nuqtalar yashirilganda ham kursor ostida haqiqiy qiymat chiqadi
            marker: { color, size: 6, opacity: showDots ? 0.45 : 0 },
            hovertemplate: `<b>${formatParam(c.param)}: %{customdata}</b>${unit}<br>%{text}<extra></extra>`,
          });
        }
        annotations.push({
          xref, yref, x: labelX, xanchor: "left", xshift: 4, y: labelY[i], yanchor: "middle",
          text: `<b>${formatParam(c.param)}</b>`, showarrow: false,
          font: { size: 13, color: "#212529" },
        });
        // Nom bilan chiziq oxirini tutashtiruvchi ingichka chiziqcha
        shapes.push({
          type: "line", layer: "below", xref, yref, line: { color, width: 1 },
          x0: c.grid[CURVE_STEPS], y0: c.y[CURVE_STEPS], x1: labelX, y1: labelY[i],
        });
      });
    });

    const period = t("{start} dan {end} gacha", { start: windowStart, end: anchor });
    return {
      data,
      layout: {
        ...axes,
        height: CURVE_PLOT_HEIGHT + 115,
        margin: { l: 50, r: 60, t: 50, b: 65 },
        // Sarlavha rasm ichida: yuklab olingan faylda ham qoladi
        title: {
          text: event ? `<b>${t("Zilzila")} ${event.date}, M=${event.mb}</b> (${period})` : period,
          font: { size: 15 }, x: 0.5, y: 0.98, yanchor: "top",
        },
        showlegend: false, annotations, shapes,
        plot_bgcolor: "#FFFFFF", paper_bgcolor: "#FFFFFF",
        font: { size: 12, color: "#212529" },
        hovermode: "closest",
      },
    };
  }, [panels, categories, days, showDots, windowStart, anchor, event, method, wellKey, wellCoords, t]);

  if (quakes.isLoading) {
    return <p className="text-sm text-muted">{t("Ma'lumot yuklanmoqda...")}</p>;
  }

  const scheme = method === "scheme";
  const hasCurves = panels.some((p) => p.list.length > 0);
  const failedWells = extraWells.filter((_, i) => extras.failed[i]);

  return (
    <div className="card p-4 min-w-0">
      <div className="flex flex-wrap items-end gap-4 mb-3">
        <div className="w-full sm:w-72">
          <label className="label" htmlFor="wc-quake">{t("Zilzila")}</label>
          <select id="wc-quake" className="input-field" value={event ? event.date : ""}
            onChange={(e) => setPickedDate(e.target.value)}>
            {!event && <option value="">{events.length
              ? t("Zilzila tanlanmagan") : t("Mos zilzila topilmadi")}</option>}
            {events.map((e) => (
              <option key={e.date} value={e.date}>
                {`${e.date} · M${e.mb} · ${t("{km} km", { km: e.r_km })}`}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="wc-anchor">{t("Davr oxiri")}</label>
          <input id="wc-anchor" type="date" className="input-field" value={anchor}
            onChange={(e) => setPickedDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="wc-days">{t("Davr, kun")}</label>
          <select id="wc-days" className="input-field" value={days}
            onChange={(e) => {
              // Davr o'zgarganda ko'rilayotgan sana o'zgarib ketmasin
              setPickedDate(anchor);
              setDays(Number(e.target.value));
            }}>
            {CURVE_WINDOWS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        {extraWells.length < CURVE_MAX_WELLS - 1 && (
          <div className="w-full sm:w-64">
            <label className="label" htmlFor="wc-add-well">{t("Yoniga quduq qo'shish")}</label>
            <select id="wc-add-well" className="input-field" value=""
              onChange={(e) => setExtraWells((prev) => [...prev, e.target.value])}>
              <option value="" disabled>{t("Skvajinani tanlang")}</option>
              {wells.filter((w) => w !== wellKey && !extraWells.includes(w)).map((w) => (
                <option key={w} value={w}>{wellLabel(w)}</option>
              ))}
            </select>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm py-2 cursor-pointer">
          <input type="checkbox" className="accent-teal shrink-0"
            checked={showDots}
            onChange={(e) => setDots((prev) => ({ ...prev, [method]: e.target.checked }))} />
          {t("O'lchov nuqtalari")}
        </label>
      </div>
      {extraWells.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {extraWells.map((w) => (
            <button key={w} type="button" title={t("Olib tashlash")}
              className="text-xs px-2 py-1 rounded-md border border-border hover:border-danger hover:text-danger"
              onClick={() => setExtraWells((prev) => prev.filter((x) => x !== w))}>
              {wellLabel(w)} ✕
            </button>
          ))}
          {extras.loading && (
            <span className="text-xs text-muted py-1">{t("Ma'lumot yuklanmoqda...")}</span>
          )}
        </div>
      )}
      {quakes.isError && (
        <p className="text-sm text-danger mb-2">{t("Zilzilalar ro'yxatini yuklab bo'lmadi.")}</p>
      )}
      {failedWells.length > 0 && (
        <p className="text-sm text-danger mb-2">
          {t("Grafiklarni yuklab bo'lmadi.")} {failedWells.map(wellLabel).join(", ")}
        </p>
      )}

      {!hasCurves ? (
        <p className="text-sm">
          {t("Chiziq chizish uchun bu davrda o'lchov kam. Davrni uzaytiring yoki boshqa sanani tanlang.")}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <div style={{ minWidth: panels.length * 340 }}>
              <Plot data={data} layout={layout}
                config={{
                  responsive: true, displaylogo: false,
                  modeBarButtonsToRemove: ["lasso2d", "select2d"],
                  toImageButtonOptions: {
                    filename: safeFileName(`${panels.map((p) => p.key).join("_")}_${anchor}_${method}`),
                    // Sxema maqola uchun: SVG kattalashtirilganda xiralashmaydi
                    format: scheme ? "svg" : "png", scale: scheme ? 1 : 2,
                  },
                }}
                style={{ width: "100%" }} useResizeHandler />
            </div>
          </div>
          <p className="text-sm text-muted my-3">
            {scheme && t("Chiziq shaklini formula belgilaydi: u faqat o'sadi yoki faqat pasayadi, tartibsiz o'lchovlardan ham silliq chiziq chiqaradi. Formula mos kelmasa (R² < {r2}), chiziq punktir.", { r2: WEAK_R2 })}{" "}
            {scheme && !showDots
              ? t("Nisbiy o'zgarishi kattaroq element balandroq turadi. O'zgarish odatdagi tebranishdan kattami, jadvaldagi σ ustunidan bilinadi.")
              : t("Har bir element o'zining shu davrdagi min–max oralig'ida, shuning uchun kichik o'zgarish ham katta ko'rinadi. O'zgarish odatdagi tebranishdan kattami, jadvalning oxirgi ustunidan bilinadi.")}
          </p>
          <CurvesTable panels={panels} scheme={scheme} />
        </>
      )}
      {panels.map((p) => (
        <div key={p.key} className="text-sm text-muted mt-2">
          {p.few.length > 0 && (
            <p>
              {panels.length > 1 && `${wellLabel(p.key)}. `}
              {t("Bu davrda {n} tadan kam o'lchov: {params}", {
                n: CURVE_MIN_POINTS, params: p.few.map(formatParam).join(", "),
              })}
            </p>
          )}
          {p.flat.length > 0 && (
            <p>
              {panels.length > 1 && `${wellLabel(p.key)}. `}
              {t("Bu davrda o'zgarmagan: {params}", { params: p.flat.map(formatParam).join(", ") })}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function CurvesTable({ panels, scheme }) {
  const { t } = useLanguage();
  const manyWells = panels.length > 1;
  const headers = [
    ...(manyWells ? ["Skvajina"] : []),
    "Parametr", "O'lchovlar", "Min", "Max", "Chiziq boshida", "Chiziq oxirida",
    ...(scheme ? ["R²"] : []),
    "O'zgarish, σ (oldingi 1 yil)",
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted">
            {headers.map((h) => (
              <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">{t(h)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {panels.flatMap((panel) => panel.list.map((c) => (
            <tr key={`${panel.key}-${c.param}`} className="border-b border-border last:border-0">
              {manyWells && (
                <td className="px-3 py-1.5 whitespace-nowrap">{wellLabel(panel.key)}</td>
              )}
              <td className="px-3 py-1.5 whitespace-nowrap">{paramAxisLabel(c.param)}</td>
              <td className="px-3 py-1.5">{c.times.length}</td>
              <td className="px-3 py-1.5">{shortNumber(c.min)}</td>
              <td className="px-3 py-1.5">{shortNumber(c.max)}</td>
              <td className="px-3 py-1.5">{shortNumber(c.start)}</td>
              <td className="px-3 py-1.5">{shortNumber(c.end)}</td>
              {scheme && <td className="px-3 py-1.5">{c.r2.toFixed(2)}</td>}
              <td className="px-3 py-1.5">
                {c.changeSigma === null ? "—" : signed(c.changeSigma)}
              </td>
            </tr>
          )))}
        </tbody>
      </table>
    </div>
  );
}

// Zilzila asosiy quduq bo'yicha tanlanadi, yonidagi quduqqacha masofa alohida
// hisoblanadi. Koordinatasi yo'q quduqda masofa noma'lum.
function distanceTo(event, key, mainKey, wellCoords) {
  if (key === mainKey) return `${event.r_km} km`;
  const c = wellCoords[key.split(" | ").pop().trim()];
  if (!c) return "?";
  const rad = Math.PI / 180;
  const a = Math.sin(((event.lat - c.lat) * rad) / 2) ** 2 +
    Math.cos(c.lat * rad) * Math.cos(event.lat * rad) *
    Math.sin(((event.lon - c.lon) * rad) / 2) ** 2;
  return `${Math.round(2 * 6371 * Math.asin(Math.sqrt(a)))} km`;
}

function signed(value) {
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(1)}`;
}

const shiftDate = (date, days) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

const ParamChart = memo(function ParamChart({ param, series, xRange, fileName }) {
  const { t } = useLanguage();
  const { data, layout } = useMemo(() => ({
    data: [
      {
        x: series.x, y: series.y, type: "scatter", mode: "lines",
        connectgaps: false, line: { color: "#0d6efd", width: 1.5 },
        hovertemplate: "%{x|%Y-%m-%d}<br><b>%{y}</b><extra></extra>",
      },
      {
        ...series.isolated, type: "scatter", mode: "markers",
        marker: { color: "#0d6efd", size: 5 }, hoverinfo: "skip",
      },
    ],
    layout: {
      height: 230,
      margin: { l: 60, r: 12, t: 8, b: 32 },
      showlegend: false,
      xaxis: { type: "date", range: xRange, gridcolor: "#EEF0F2" },
      yaxis: {
        title: { text: paramAxisLabel(param) }, gridcolor: "#EEF0F2",
        zeroline: false, automargin: true, exponentformat: "none",
      },
      plot_bgcolor: "#FFFFFF", paper_bgcolor: "#FFFFFF",
      font: { size: 11, color: "#212529" },
      hovermode: "x",
    },
  }), [series, xRange, param]);

  return (
    <div className="card p-4 min-w-0">
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h3 className="text-base">{formatParam(param)}</h3>
        <p className="text-xs text-muted">
          {t("{count} ta o'lchov", { count: series.count })}
          {series.hiddenZeros > 0 &&
            ` · ${t("{count} ta 0 yashirilgan", { count: series.hiddenZeros })}`}
        </p>
      </div>
      <Plot data={data} layout={layout}
        config={{
          responsive: true, displaylogo: false,
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          toImageButtonOptions: { filename: safeFileName(fileName), scale: 2 },
        }}
        style={{ width: "100%" }} useResizeHandler />
    </div>
  );
});
