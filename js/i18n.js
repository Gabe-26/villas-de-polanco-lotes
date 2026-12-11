// Spanish first, English second. Every key exists in both languages.
export const STRINGS = {
  es: {
    tagline: "Intipucá, La Unión, El Salvador",
    stats: "{lots} lotes residenciales y {com} comerciales en {ha} ha",
    loading: "Cargando el plano…",
    loadError: "No se pudo cargar el plano. Recarga la página para intentarlo de nuevo.",
    searchLabel: "Buscar lote",
    searchPlaceholder: "Buscar lote (ej. A-12)",
    searchNone: "Ningún lote coincide con «{q}»",
    resultLot: "Lote {n}, Polígono {b}",
    resultCommercial: "Lote comercial L-{n}",
    notFound: "Lote no encontrado",
    langLabel: "Idioma",
    mapLabel: "Plano de lotes de Villas de Polanco",
    zoomIn: "Acercar",
    zoomOut: "Alejar",
    zoomReset: "Ver todo el plano",
    legendTitle: "Leyenda",
    legendAvailable: "Lote disponible",
    legendCommercial: "Lote comercial",
    legendGreen: "Área verde",
    legendProtection: "Zona de protección",
    north: "Norte",
    lotTitle: "Lote {n}",
    commercialTitle: "Lote L-{n}",
    blockName: "Polígono {b}",
    commercialZone: "Zona comercial",
    statusAvailable: "Disponible",
    areaLabel: "Superficie",
    areaCaption: "Área según plano de distribución",
    frontLabel: "Frente",
    frontValue: "≈ {w} m",
    dimsLabel: "Frente × fondo",
    dimsValue: "≈ {w} × {d} m",
    streetLabel: "Da a",
    entranceLabel: "Entrada principal",
    greenLabel: "Área verde más cercana",
    metres: "≈ {d} m",
    approxNote: "Distancias aproximadas en línea recta.",
    protectionNote: "Colinda con zona de protección natural",
    btn3d: "Ver en 3D",
    btnInterest: "Me interesa",
    btnShare: "Compartir",
    close: "Cerrar",
    clearSearch: "Borrar búsqueda",
    soon: "Disponible próximamente",
    greenRecreativa: "Área verde recreativa {n}",
    greenEcologica: "Área verde ecológica {n}",
    social: "Equipamiento social",
    toward: "Hacia {place}",
    entrance: "Entrada",
  },
  en: {
    tagline: "Intipucá, La Unión, El Salvador",
    stats: "{lots} residential and {com} commercial lots on {ha} ha",
    loading: "Loading the site plan…",
    loadError: "The site plan didn't load. Reload the page to try again.",
    searchLabel: "Find a lot",
    searchPlaceholder: "Find a lot (e.g. A-12)",
    searchNone: "No lot matches “{q}”",
    resultLot: "Lot {n}, Block {b}",
    resultCommercial: "Commercial lot L-{n}",
    notFound: "Lot not found",
    langLabel: "Language",
    mapLabel: "Villas de Polanco lot plan",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    zoomReset: "Show the whole plan",
    legendTitle: "Legend",
    legendAvailable: "Available lot",
    legendCommercial: "Commercial lot",
    legendGreen: "Green area",
    legendProtection: "Protected zone",
    north: "North",
    lotTitle: "Lot {n}",
    commercialTitle: "Lot L-{n}",
    blockName: "Block {b}",
    commercialZone: "Commercial zone",
    statusAvailable: "Available",
    areaLabel: "Area",
    areaCaption: "Area per subdivision plan",
    frontLabel: "Frontage",
    frontValue: "≈ {w} m",
    dimsLabel: "Frontage × depth",
    dimsValue: "≈ {w} × {d} m",
    streetLabel: "Faces",
    entranceLabel: "Main entrance",
    greenLabel: "Nearest green area",
    metres: "≈ {d} m",
    approxNote: "Approximate straight-line distances.",
    protectionNote: "Borders a natural protection zone",
    btn3d: "View in 3D",
    btnInterest: "I'm interested",
    btnShare: "Share",
    close: "Close",
    clearSearch: "Clear search",
    soon: "Coming soon",
    greenRecreativa: "Recreation park {n}",
    greenEcologica: "Ecological green area {n}",
    social: "Community facilities",
    toward: "To {place}",
    entrance: "Entrance",
  },
};

let lang = "es";

/**
 * Areas as whole square metres with comma thousands, as on the official plan
 * (601.30 → "601", 18042.29 → "18,042"). Same grouping in Spanish and English.
 */
export function fmtArea(m2, l = lang) { // eslint-disable-line no-unused-vars
  return Math.round(m2).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function setLang(l) {
  if (Object.prototype.hasOwnProperty.call(STRINGS, l)) lang = l;
  return lang;
}

export function getLang() {
  return lang;
}

export function t(key, vars = {}) {
  const s = STRINGS[lang][key] ?? STRINGS.es[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}
