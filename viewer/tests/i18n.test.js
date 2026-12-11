import { test, assert, eq } from "./harness.js";
import { STRINGS, t, setLang, getLang } from "../js/i18n.js";

test("i18n parity: same key set in es and en, no empty strings", () => {
  const es = Object.keys(STRINGS.es).sort();
  const en = Object.keys(STRINGS.en).sort();
  eq(es, en, "key sets");
  assert(es.length > 10, "has strings");
  for (const lang of ["es", "en"]) {
    for (const [k, v] of Object.entries(STRINGS[lang])) {
      assert(typeof v === "string" && v.trim() !== "", `${lang}.${k} empty`);
    }
  }
});

test("placeholders match between languages", () => {
  assert(Object.keys(STRINGS.es).length > 10, "has strings");
  const vars = (s) => (s.match(/\{(\w+)\}/g) || []).sort().join(",");
  for (const k of Object.keys(STRINGS.es)) {
    eq(vars(STRINGS.en[k]), vars(STRINGS.es[k]), k);
  }
});

test("t() interpolates and follows setLang", () => {
  const prev = getLang();
  setLang("es");
  eq(getLang(), "es");
  eq(t("notFound"), "Lote no encontrado");
  eq(t("protectionNote"), "Colinda con zona de protección natural");
  setLang("en");
  eq(t("notFound"), "Lot not found");
  assert(t("lotTitle", { n: 12 }).includes("12"));
  setLang("xx");
  eq(getLang(), "en", "unknown language is ignored");
  setLang(prev);
});
