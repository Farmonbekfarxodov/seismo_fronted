import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider, useLanguage } from "./i18n/LanguageContext";
import Layout from "./components/Layout";
import ErrorBoundary from "./components/ErrorBoundary";
import ProtectedRoute from "./components/ProtectedRoute";
import NotFound from "./pages/NotFound";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";

// Og'ir sahifalar (plotly, leaflet) faqat ochilganda yuklanadi —
// boshlang'ich yuklanish bir necha barobar tezlashadi
const Seismos = lazy(() => import("./pages/Seismos"));
const Magnitka = lazy(() => import("./pages/Magnitka"));
const Anomaly = lazy(() => import("./pages/Anomaly"));
const Informativlik = lazy(() => import("./pages/Informativlik"));
const Catalog = lazy(() => import("./pages/Catalog"));
const DownloadBase = lazy(() => import("./pages/DownloadBase"));
const EpochAnalysis = lazy(() => import("./pages/EpochAnalysis"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

function PageLoader() {
  const { t } = useLanguage();
  return <p className="text-sm text-muted p-8 text-center">{t("Sahifa yuklanmoqda...")}</p>;
}

export default function App() {
  return (
    // LanguageProvider eng tashqarida — shu orqali ixtiyoriy komponent
    // useLanguage() bilan joriy til va t() funksiyasiga murojaat qiladi
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        {/* useTransitions={false}: og'ir sahifa yuklanguncha "Sahifa yuklanmoqda..." ko'rinadi,
            aks holda bosilgandan keyin eski sahifa qotib turadi */}
        <BrowserRouter useTransitions={false}>
          <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/login" element={<Login />} />

              <Route element={<ProtectedRoute />}>
                <Route element={<Layout />}>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/seismos" element={<Seismos />} />
                  <Route path="/epoch" element={<EpochAnalysis />} />
                  <Route path="/magnitka" element={<Magnitka />} />
                  <Route path="/anomaly" element={<Anomaly />} />
                  <Route path="/informativlik" element={<Informativlik />} />
                  <Route path="/catalog" element={<Catalog />} />
                  <Route path="/download-base" element={<DownloadBase />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            </Routes>
          </Suspense>
          </ErrorBoundary>
        </BrowserRouter>
      </QueryClientProvider>
    </LanguageProvider>
  );
}
