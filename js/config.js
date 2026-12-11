// Single place for deployment settings.
export const CONFIG = {
  // WhatsApp number for leads, digits only with country code (e.g. "503XXXXXXXX").
  // Empty until the owner provides one; the lead flow then copies the message instead.
  whatsapp: "",
  siteData: "data/site.json",
  defaultLang: "es",
  storageKey: "vdp-lang",
  // Width (CSS px) at and above which the lot card is a side panel instead of a bottom sheet.
  wideMin: 700,
};
