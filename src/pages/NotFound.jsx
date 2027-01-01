import { Link } from "react-router-dom";
import { useLanguage } from "../i18n/LanguageContext";

export default function NotFound() {
  const { t } = useLanguage();
  return (
    <div className="max-w-lg mx-auto mt-16 card text-center">
      <h1 className="text-lg mb-2">{t("Sahifa topilmadi")}</h1>
      <p className="text-sm text-muted mb-4">{t("Manzil noto'g'ri yozilgan yoki sahifa o'chirilgan.")}</p>
      <Link to="/" className="btn-primary inline-block">{t("Bosh sahifaga qaytish")}</Link>
    </div>
  );
}
