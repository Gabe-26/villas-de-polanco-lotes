// Lead message and WhatsApp link for a lot (pure; no DOM).
import { CONFIG } from "./config.js";
import { STRINGS } from "./i18n.js";
import { DESIGNS } from "./houses.js";

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));

/**
 * The buyer's message naming the lot and, for residential lots, the chosen design:
 * "Hola, me interesa el Lote 12 del Polígono A en Villas de Polanco (diseño Ceiba)."
 * designId may be null (from the map card); commercial lots never name a design.
 */
export function leadText(lot, designId, lang = "es") {
  const S = STRINGS[lang] || STRINGS.es;
  if (lot.kind === "commercial") return fill(S.leadCommercial, { n: lot.number });
  const design = designId ? DESIGNS.find((d) => d.id === designId) : null;
  return design
    ? fill(S.leadLotDesign, { n: lot.number, b: lot.block, design: design.name })
    : fill(S.leadLot, { n: lot.number, b: lot.block });
}

/** wa.me link with the message, or null while CONFIG.whatsapp is empty. */
export function leadUrl(lot, designId, lang = "es") {
  const num = String(CONFIG.whatsapp || "").replace(/\D/g, "");
  if (!num) return null;
  return `https://wa.me/${num}?text=${encodeURIComponent(leadText(lot, designId, lang))}`;
}
