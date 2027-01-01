import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { useLanguage } from "../i18n/LanguageContext";
import { formatParam } from "../utils/chemFormat";
import { runParts, splitDates } from "../utils/uploadParts";

// Magnitka bitta so'rovda ko'pi bilan shuncha kun yuklanadi (backend 7 kundan oladi)
const MAGNITKA_PART_DAYS = 28;

/*
 * Eski /upload/ sahifasining aynan nusxasi — 4 ta bo'lim:
 *   1) Saytdan (API) avtomatik yuklab bazaga yozish   -> POST /upload/api/
 *   2) Excel faylni o'qib bazaga yozish               -> POST /upload/excel/
 *   3) Ma'lumotlarni geoseysmoga yuklash (transfer)   -> POST /upload/transfer/
 *   4) Magnitka ma'lumotlarini bazaga yuklash         -> POST /upload/magnitka/
 *   5) SPM fayldan geoseysmoga yuklash                -> POST /upload/spm/...
 *   6) alldata dagi xato qiymatni tuzatish            -> GET  /upload/correct/value/
 *                                                        POST /upload/correct/
 *
 * Stansiya/quduq ro'yxatlari:
 *   1,3-bo'lim: GET /upload/stations-wells/  (STATIONS_AND_WELLS)
 *   4-bo'lim:   GET /upload/get-stations/    (DB'dagi stations jadvali)
 */

// Eski JS'dagi formatDateToDDMMYYYY bilan bir xil
function toDDMMYYYY(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

async function fetchStationsWells() {
  const { data } = await apiClient.get("/upload/stations-wells/");
  return data.data; // { CODE: {name, wells:[{api_well, db_well}]}, ... }
}

async function fetchMagnitkaStations() {
  const { data } = await apiClient.get("/upload/get-stations/");
  return data.data; // [{id, code, name, ...}]
}

export default function DownloadBase() {
  const { t } = useLanguage();
  const stationsWells = useQuery({
    queryKey: ["stations-wells"],
    queryFn: fetchStationsWells,
  });
  const magnitkaStations = useQuery({
    queryKey: ["magnitka-db-stations"],
    queryFn: fetchMagnitkaStations,
  });

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="text-2xl text-center mb-6">{t("Ma'lumotlarni bazaga yuklash")}</h1>

      {/* 2 ustunli gorizontal joylashuv */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <ApiSection stations={stationsWells.data} />
        <ExcelSection />
        <TransferSection stations={stationsWells.data} />
        <MagnitkaSection stations={magnitkaStations.data} />
        <SpmSection />
        <CorrectionSection />
      </div>
    </div>
  );
}

function Msg({ result }) {
  if (!result) return null;
  return (
    <p className={`mt-3 text-center font-bold text-sm ${result.success ? "text-green-600" : "text-danger"}`}>
      {result.message}
    </p>
  );
}

/* Stansiya + quduq juft selecti (1- va 3-bo'limlarda bir xil) */
function StationWellSelects({ stations, station, setStation, well, setWell }) {
  const { t } = useLanguage();
  const wells = station !== "all" && stations?.[station]?.wells
    ? stations[station].wells
    : [];

  return (
    <>
      <div>
        <label className="label">{t("Stansiyani tanlang:")}</label>
        <select className="input-field" value={station}
          onChange={(e) => { setStation(e.target.value); setWell("all_wells"); }}>
          <option value="all">{t("Hammasi")}</option>
          {stations && Object.keys(stations).map((code) => (
            <option key={code} value={code}>{stations[code]?.name || code}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">{t("Quduqni tanlang:")}</label>
        <select className="input-field" value={well} disabled={station === "all"}
          onChange={(e) => setWell(e.target.value)}>
          <option value="all_wells">{t("Hammasi")}</option>
          {wells.map((w) => (
            <option key={w.db_well} value={w.api_well}>{w.db_well}</option>
          ))}
        </select>
      </div>
    </>
  );
}

/* ============ 1) API dan yuklash (yashil tugma) ============ */
function ApiSection({ stations }) {
  const { t } = useLanguage();
  const [station, setStation] = useState("all");
  const [well, setWell] = useState("all_wells");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (new Date(dates.end) < new Date(dates.start)) {
      setResult({ success: false, message: t("Yakuniy sana boshlang'ich sanadan keyin bo'lishi kerak!") });
      return;
    }
    setLoading(true);
    setResult({ success: true, message: t("Yuklanmoqda...") });
    const send = async (stationCode, wellCode) => {
      const { data } = await apiClient.post("/upload/api/", {
        station: stationCode, well: wellCode,
        start_date: toDDMMYYYY(dates.start),
        end_date: toDDMMYYYY(dates.end),
      });
      return data;
    };
    try {
      if (station !== "all") {
        setResult(await send(station, well));
        return;
      }
      // "Hammasi": stansiyalar bittadan yuklanadi, so'rov 120 soniyadan oshmasin
      const name = (code) => stations[code]?.name || code;
      const { done, failed } = await runParts(
        Object.keys(stations),
        (code) => send(code, "all_wells"),
        (i, total, code) => setResult({
          success: true,
          message: t("Yuklanmoqda: {i}/{total} ({name})", { i, total, name: name(code) }),
        }),
      );
      const sum = (key) => done.reduce((s, d) => s + (d.data.stats?.[key] || 0), 0);
      const notLoaded = [
        ...done.flatMap((d) => d.data.failed || []),
        ...failed.map((f) => name(f.part)),
      ];
      const counts = [
        [t("{count} ta qiymat bazaga yozildi.", { count: sum("written") }), true],
        [t("Bazada allaqachon bor: {count} ta.", { count: sum("existing") }), sum("existing")],
        [t("Bazada boshqa qiymat bor, tegilmadi: {count} ta.", { count: sum("conflict") }), sum("conflict")],
        [t("0 bo'lgani uchun yozilmadi: {count} ta.", { count: sum("zeros") }), sum("zeros")],
        [t("Yozib bo'lmadi: {count} ta.", { count: sum("invalid") }), sum("invalid")],
        [t("Yuklanmadi, qayta yuklang: {list}.", { list: notLoaded.join(", ") }), notLoaded.length],
      ];
      setResult({
        success: notLoaded.length === 0,
        message: counts.filter(([, show]) => show).map(([text]) => text).join(" "),
      });
    } catch (err) {
      setResult({ success: false, message: err.response?.data?.message || t("Xatolik yuz berdi") });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-3">
      <h2 className="text-lg">{t("1) Saytdan (API) avtomatik yuklab bazaga yozish")}</h2>
      <StationWellSelects stations={stations}
        station={station} setStation={setStation} well={well} setWell={setWell} />
      <div>
        <label className="label">{t("Boshlang'ich sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} />
      </div>
      <div>
        <label className="label">{t("Yakuniy sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} />
      </div>
      <button type="submit" disabled={loading || !stations}
        className="w-full rounded-md bg-green-600 hover:bg-green-700 text-white font-medium py-2 transition-colors disabled:opacity-50">
        {t("API dan Yuklash")}
      </button>
      <Msg result={result} />
    </form>
  );
}

/* ============ 2) Excel yuklash (ko'k tugma) ============ */
function ExcelSection() {
  const { t } = useLanguage();
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!file) {
      setResult({ success: false, message: t("Iltimos Excel fayl tanlang!") });
      return;
    }
    // Eski sahifadagi qoidaning aynan o'zi
    if (!file.name.startsWith("Gidrogeoseysmologiya")) {
      setResult({ success: false, message: t("Fayl nomi 'Gidrogeoseysmologiya' bilan boshlanishi shart!") });
      return;
    }
    setLoading(true);
    setResult({ success: true, message: t("Excel yuklanmoqda...") });
    try {
      const body = new FormData();
      body.append("file", file);
      const { data } = await apiClient.post("/upload/excel/", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setResult(data);
    } catch (err) {
      setResult({ success: false, message: err.response?.data?.message || t("Xatolik yuz berdi") });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-3">
      <h2 className="text-lg">{t("2) Excel faylni o'qib bazaga yozish")}</h2>
      <p className="text-sm text-muted">
        {t("Talab: fayl nomi")} <b className="text-ink-100">Gidrogeoseysmologiya</b> {t("so'zi bilan boshlanishi shart (masalan:")} <i>Gidrogeoseysmologiya-SKV_2026.xlsx</i>)
      </p>
      <div>
        <label className="label">{t("Excel fayl (.xlsx):")}</label>
        <input type="file" accept=".xlsx" required className="input-field"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </div>
      <button type="submit" disabled={loading}
        className="w-full rounded-md bg-teal hover:bg-teal-dark text-white font-medium py-2 transition-colors disabled:opacity-50">
        {t("Excel dan Yuklash")}
      </button>
      <Msg result={result} />
    </form>
  );
}

/* ============ 3) Geoseysmoga yuklash / transfer (sariq tugma) ============ */
function TransferSection({ stations }) {
  const { t } = useLanguage();
  const [station, setStation] = useState("all");
  const [well, setWell] = useState("all_wells");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (new Date(dates.end) < new Date(dates.start)) {
      setResult({ success: false, message: t("Yakuniy sana boshlang'ich sanadan keyin bo'lishi kerak!") });
      return;
    }
    setLoading(true);
    setResult({ success: true, message: t("Yangi bazaga ko'chirilmoqda...") });
    try {
      const { data } = await apiClient.post("/upload/transfer/", {
        station, well,
        start_date: toDDMMYYYY(dates.start),
        end_date: toDDMMYYYY(dates.end),
      });
      setResult(data);
    } catch (err) {
      setResult({ success: false, message: err.response?.data?.message || t("Xatolik yuz berdi") });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-3 border-yellow-400">
      <h2 className="text-lg">{t("3) Ma'lumotlarni geoseysmoga yuklash")}</h2>
      <StationWellSelects stations={stations}
        station={station} setStation={setStation} well={well} setWell={setWell} />
      <div>
        <label className="label">{t("Boshlang'ich sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} />
      </div>
      <div>
        <label className="label">{t("Yakuniy sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} />
      </div>
      <button type="submit" disabled={loading}
        className="w-full rounded-md bg-yellow-400 hover:bg-yellow-500 text-ink-50 font-semibold py-2 transition-colors disabled:opacity-50">
        {t("Geoseysmoga yuklash")}
      </button>
      <Msg result={result} />
    </form>
  );
}

/* ============ 4) Magnitka (moviy/cyan tugma) ============ */
function MagnitkaSection({ stations }) {
  const { t } = useLanguage();
  const [stationCode, setStationCode] = useState("");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (new Date(dates.end) < new Date(dates.start)) {
      setResult({ success: false, message: t("Yakuniy sana boshlang'ich sanadan keyin bo'lishi kerak!") });
      return;
    }
    setLoading(true);
    setResult({ success: true, message: t("Magnitka ma'lumotlari yuklanmoqda...") });
    const send = async ({ start, end }) => {
      try {
        const { data } = await apiClient.post("/upload/magnitka/", {
          date_start: start,
          date_end: end,
          station_code: stationCode || null,
        });
        return data;
      } catch (err) {
        // Bu oraliqda o'lchov yo'q — xato emas
        if (err.response?.data?.empty) return { success: true, processed: 0 };
        throw err;
      }
    };
    try {
      const { done, failed } = await runParts(
        splitDates(dates.start, dates.end, MAGNITKA_PART_DAYS),
        send,
        (i, total, part) => setResult({
          success: true,
          message: t("Yuklanmoqda: {i}/{total} ({name})", { i, total, name: `${part.start} – ${part.end}` }),
        }),
      );
      const processed = done.reduce((s, d) => s + (d.data.processed || 0), 0);
      const notLoaded = [
        ...done.flatMap((d) => d.data.failed_ranges || []),
        ...failed.map(({ part }) => [part.start, part.end]),
      ].map(([a, b]) => `${a} – ${b}`);
      const reason = failed.find((f) => f.error?.response?.data?.message)?.error.response.data.message;
      const messages = [];
      if (processed || !notLoaded.length) {
        messages.push(processed
          ? t("Jami {count} ta yozuv qayta ishlandi.", { count: processed })
          : t("Tanlangan sanalarda ma'lumot topilmadi."));
      }
      if (notLoaded.length) {
        messages.push(t("Yuklanmadi, qayta yuklang: {list}.", { list: notLoaded.join(", ") }));
        if (reason) messages.push(reason);
      }
      setResult({ success: processed > 0 && !notLoaded.length, message: messages.join(" ") });
    } catch (err) {
      setResult({ success: false, message: err.response?.data?.message || t("Xatolik yuz berdi") });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-3 border-cyan-300">
      <h2 className="text-lg">{t("4) Magnitka ma'lumotlarini bazaga yuklash")}</h2>
      <div>
        <label className="label">{t("Stansiyani tanlang:")}</label>
        <select className="input-field" value={stationCode}
          onChange={(e) => setStationCode(e.target.value)}>
          <option value="">{t("Hammasi")}</option>
          {stations?.map((s) => (
            <option key={s.id} value={s.code}>{s.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">{t("Boshlang'ich sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} />
      </div>
      <div>
        <label className="label">{t("Yakuniy sana:")}</label>
        <input type="date" required min="1960-01-01" max="2100-12-31" className="input-field"
          value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} />
      </div>
      <button type="submit" disabled={loading}
        className="w-full rounded-md text-ink-50 font-semibold py-2 transition-colors disabled:opacity-50"
        style={{ background: "#0dcaf0" }}>
        {t("Magnitka ma'lumotlarini yuklash")}
      </button>
      <Msg result={result} />
    </form>
  );
}


/* ============ 5) SPM fayldan geoseysmoga yuklash ============
   Desktop SPM_fayldan_serverga_yuklash.py skriptining web versiyasi.
   Ikkala usul: brauzerdan fayl(lar) yuklash YOKI serverdagi papkadan o'qish. */
function SpmSection() {
  const { t } = useLanguage();
  const [mode, setMode] = useState("files");
  const [files, setFiles] = useState([]);
  const [folder, setFolder] = useState("");
  const [deleteAfter, setDeleteAfter] = useState(false);
  const [result, setResult] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setLoading(true);
    setResult(null);
    setReport(null);
    try {
      let data;
      if (mode === "files") {
        if (!files.length) {
          setResult({ success: false, message: t("Kamida bitta fayl tanlang!") });
          return;
        }
        const bad = files.filter(
          (f) => !f.name.startsWith("Gidrogeoseysmologiya") || !f.name.endsWith(".xlsx")
        );
        if (bad.length) {
          setResult({
            success: false,
            message: t("Fayl nomi 'Gidrogeoseysmologiya' bilan boshlanib .xlsx bo'lishi shart:") +
              " " + bad.map((f) => f.name).join(", "),
          });
          return;
        }
        const body = new FormData();
        files.forEach((f) => body.append("files", f));
        ({ data } = await apiClient.post("/upload/spm/files/", body, {
          headers: { "Content-Type": "multipart/form-data" },
        }));
      } else {
        if (!folder.trim()) {
          setResult({ success: false, message: t("Papka yo'lini kiriting!") });
          return;
        }
        ({ data } = await apiClient.post("/upload/spm/folder/", {
          folder_path: folder.trim(),
          delete_after: deleteAfter,
        }));
      }
      setResult({ success: data.success, message: data.message });
      setReport(data.results || null);
    } catch (err) {
      setResult({
        success: false,
        message: err.response?.data?.message || t("Xatolik yuz berdi"),
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-3 border-purple-300 lg:col-span-2">
      <h2 className="text-lg">{t("5) SPM fayldan geoseysmoga yuklash")}</h2>
      <p className="text-sm text-muted">
        {t("Gidrogeoseysmologiya-*.xlsx fayllardagi o'lchovlar geoseysmo bazasiga (3-bo'lim bilan bir xil server) yoziladi. Har parametr uchun oxirgi to'ldirilgan sanadan keyingi, bo'sh bo'lmagan qiymatlar qo'shiladi. 0 \"ma'lumot yo'q\" deb olinadi va yozilmaydi.")}
      </p>

      <div className="flex gap-2">
        {[
          { id: "files", label: t("Fayllarni yuklash") },
          { id: "folder", label: t("Serverdagi papkadan") },
        ].map((tab) => (
          <button key={tab.id} type="button" onClick={() => setMode(tab.id)}
            className={`px-3 py-1.5 text-sm rounded-md border transition-colors ${
              mode === tab.id
                ? "border-purple-500 text-purple-700 bg-purple-50"
                : "border-border text-muted hover:text-ink-100"
            }`}>
            {tab.label}
          </button>
        ))}
      </div>

      {mode === "files" ? (
        <div>
          <label className="label">{t("Excel fayllar (bir nechtasini tanlash mumkin):")}</label>
          <input type="file" accept=".xlsx" multiple className="input-field"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          {files.length > 0 && (
            <p className="text-xs text-muted mt-1">
              {t("{count} ta fayl tanlandi", { count: files.length })}
            </p>
          )}
        </div>
      ) : (
        <>
          <div>
            <label className="label">{t("Serverdagi papka yo'li:")}</label>
            <input className="input-field" placeholder="/home/user/spm_fayllar"
              value={folder} onChange={(e) => setFolder(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="accent-teal" checked={deleteAfter}
              onChange={(e) => setDeleteAfter(e.target.checked)} />
            {t("O'qilgandan keyin fayllar papkadan o'chirilsin")}
            <span className="text-xs text-muted">{t("(desktop dastur xatti-harakati)")}</span>
          </label>
        </>
      )}

      <button type="submit" disabled={loading}
        className="w-full rounded-md bg-purple-600 hover:bg-purple-700 text-white font-medium py-2 transition-colors disabled:opacity-50">
        {loading ? t("Yuklanmoqda... (fayllar soniga qarab vaqt oladi)") : t("Geoseysmoga yozish")}
      </button>

      <Msg result={result} />

      {/* Har fayl bo'yicha hisobot (desktop skript konsolidagi ma'lumotning o'rnini bosadi) */}
      {report && (
        <div className="border border-border rounded-md divide-y divide-border text-sm">
          {report.map((r, i) => (
            <div key={i} className="p-3">
              <p className="font-medium">
                {r.skvajina} <span className="text-muted font-normal">({r.file})</span>
              </p>
              {r.params.length > 0 && (
                <p className="text-muted mt-1">
                  {r.params.map((p) => t("{name}: {count} ta yangilandi", { name: formatParam(p.name), count: p.updated })).join(" · ")}
                </p>
              )}
              {r.warnings.map((w, j) => (
                <p key={j} className="text-amber mt-1">⚠ {w}</p>
              ))}
            </div>
          ))}
        </div>
      )}
    </form>
  );
}


/* ============ 6) Bazadagi qiymatni tuzatish ============
   Stansiya -> quduq -> parametr -> sana tanlanadi, alldata dagi joriy qiymat
   avtomatik chiqadi, yangi qiymat yozilib "Tasdiqlash" bosilganda bazaga saqlanadi. */
async function fetchCorrectionOptions() {
  const { data } = await apiClient.get("/upload/correct/options/");
  return data.data; // { stansiya: { skvajina: [{param, ssdi_id}] } }
}

function formatValue(v) {
  if (v === null || v === undefined) return null;
  // FLOAT ustundagi 3.299999952316284 kabi shovqinni yashirish
  return String(Number(v.toPrecision(7)));
}

function CorrectionSection() {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [station, setStation] = useState("");
  const [well, setWell] = useState("");
  const [param, setParam] = useState("");
  const [date, setDate] = useState("");
  const [selectedTime, setSelectedTime] = useState("");
  const [newValue, setNewValue] = useState("");
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);

  const options = useQuery({
    queryKey: ["correct-options"],
    queryFn: fetchCorrectionOptions,
    staleTime: 10 * 60 * 1000,
  });
  const tree = options.data || {};
  const wells = station ? Object.keys(tree[station] || {}).sort() : [];
  const params = station && well ? tree[station]?.[well] || [] : [];

  const ready = Boolean(station && well && param && date);
  const lookupKey = ["correct-value", station, well, param, date];
  const current = useQuery({
    queryKey: lookupKey,
    enabled: ready,
    retry: false,
    queryFn: async () => {
      const { data } = await apiClient.get("/upload/correct/value/", {
        params: { station, well, param, date },
      });
      return data; // { ssdi_id, entries: [{datetime, value}] }
    },
  });

  const entries = current.data?.entries || [];
  // Bir kunda bir nechta o'lchov vaqti bo'lsa foydalanuvchi tanlaydi
  const entry = entries.find((e) => e.datetime === selectedTime) || entries[0] || null;

  function resetBelow(level) {
    if (level <= 0) setWell("");
    if (level <= 1) setParam("");
    setSelectedTime("");
    setNewValue("");
    setResult(null);
  }

  async function submit(e) {
    e.preventDefault();
    const num = Number(String(newValue).replace(",", "."));
    if (newValue.trim() === "" || !Number.isFinite(num)) {
      setResult({ success: false, message: t("Yangi qiymat son bo'lishi kerak!") });
      return;
    }
    setSaving(true);
    setResult(null);
    try {
      const { data } = await apiClient.post("/upload/correct/", {
        station, well, param, date,
        datetime: entry?.datetime || null,
        old_value: entry ? entry.value : null,
        new_value: num,
      });
      setResult(data);
      setNewValue("");
      setSelectedTime(data.datetime || "");
      await queryClient.invalidateQueries({ queryKey: lookupKey });
    } catch (err) {
      setResult({ success: false, message: err.response?.data?.message || t("Xatolik yuz berdi") });
      // 409 bo'lsa bazadagi yangi qiymatni ko'rsatamiz
      if (err.response?.status === 409) queryClient.invalidateQueries({ queryKey: lookupKey });
    } finally {
      setSaving(false);
    }
  }

  const lookupError = current.isError
    ? current.error?.response?.data?.message || t("Xatolik yuz berdi")
    : null;

  return (
    <form onSubmit={submit} className="card space-y-3 border-red-300 lg:col-span-2">
      <h2 className="text-lg">{t("6) Bazadagi qiymatni tuzatish")}</h2>
      <p className="text-sm text-muted">
        {t("alldata jadvalidagi xato qiymatni almashtirish: stansiya, quduq, parametr va sanani tanlang — joriy qiymat avtomatik chiqadi. Yangi qiymatni yozib \"Tasdiqlash\"ni bosing.")}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div>
          <label className="label">{t("Stansiyani tanlang:")}</label>
          <select className="input-field" value={station}
            onChange={(e) => { setStation(e.target.value); resetBelow(0); }}>
            <option value="">{options.isLoading ? t("Yuklanmoqda...") : "—"}</option>
            {Object.keys(tree).sort().map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">{t("Quduqni tanlang:")}</label>
          <select className="input-field" value={well} disabled={!station}
            onChange={(e) => { setWell(e.target.value); resetBelow(1); }}>
            <option value="">—</option>
            {wells.map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
        </div>
        <div>
          <label className="label">{t("Parametrni tanlang:")}</label>
          <select className="input-field" value={param} disabled={!well}
            onChange={(e) => { setParam(e.target.value); resetBelow(2); }}>
            <option value="">—</option>
            {params.map((p) => (
              <option key={p.ssdi_id} value={p.param}>{formatParam(p.param)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">{t("Sana:")}</label>
          <input type="date" min="1960-01-01" max="2100-12-31" className="input-field"
            value={date} onChange={(e) => { setDate(e.target.value); resetBelow(3); }} />
        </div>
      </div>

      {options.isError && (
        <p className="text-sm text-danger">{t("Stansiyalar ro'yxatini yuklab bo'lmadi.")}</p>
      )}

      {ready && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label className="label">{t("Bazadagi joriy qiymat:")}</label>
            {entries.length > 1 && (
              <select className="input-field mb-2" value={entry?.datetime || ""}
                onChange={(e) => { setSelectedTime(e.target.value); setResult(null); }}>
                {entries.map((en) => (
                  <option key={en.datetime} value={en.datetime}>
                    {en.datetime.slice(11, 16)} — {formatValue(en.value) ?? t("bo'sh")}
                  </option>
                ))}
              </select>
            )}
            <div className="input-field bg-gray-50 font-mono">
              {current.isFetching
                ? t("Yuklanmoqda...")
                : lookupError
                  ? <span className="text-danger">{lookupError}</span>
                  : entry
                    ? (formatValue(entry.value) ?? <span className="text-muted">{t("bo'sh")}</span>)
                    : <span className="text-muted">{t("Bu sanada yozuv yo'q (yangi qator qo'shiladi)")}</span>}
            </div>
          </div>
          <div>
            <label className="label">{t("Yangi qiymat:")}</label>
            <input type="text" inputMode="decimal" className="input-field font-mono"
              placeholder="0.00" value={newValue} disabled={current.isFetching || !!lookupError}
              onChange={(e) => { setNewValue(e.target.value); setResult(null); }} />
          </div>
          <button type="submit"
            disabled={saving || current.isFetching || !!lookupError || newValue.trim() === ""}
            className="w-full rounded-md bg-red-600 hover:bg-red-700 text-white font-medium py-2 transition-colors disabled:opacity-50">
            {saving ? t("Saqlanmoqda...") : t("Tasdiqlash")}
          </button>
        </div>
      )}

      <Msg result={result} />
    </form>
  );
}
