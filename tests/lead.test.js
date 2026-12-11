import { test, eq } from "./harness.js";
import { CONFIG } from "../js/config.js";
import { leadText, leadUrl } from "../js/lead.js";

const a12 = { id: "a-12", block: "A", number: "12", kind: "residential", area_m2: 600 };
const l7 = { id: "com-7", block: "L", number: "7", kind: "commercial", area_m2: 900 };

function withNumber(num, fn) {
  const prev = CONFIG.whatsapp;
  CONFIG.whatsapp = num;
  try { fn(); } finally { CONFIG.whatsapp = prev; }
}

const ES_CEIBA = "Hola, me interesa el Lote 12 del Polígono A en Villas de Polanco (diseño Ceiba).";

test("leadText ES: lot with design, without design, commercial", () => {
  eq(leadText(a12, "ceiba", "es"), ES_CEIBA);
  eq(leadText(a12, null, "es"), "Hola, me interesa el Lote 12 del Polígono A en Villas de Polanco.");
  eq(leadText(l7, null, "es"), "Hola, me interesa el Lote comercial L-7 en Villas de Polanco.");
  eq(leadText(l7, "ceiba", "es"), "Hola, me interesa el Lote comercial L-7 en Villas de Polanco.", "commercial ignores design");
});

test("leadText EN: lot with design, without design, commercial", () => {
  eq(leadText(a12, "pacifico", "en"), "Hello, I'm interested in Lot 12, Block A at Villas de Polanco (Pacífico design).");
  eq(leadText(a12, null, "en"), "Hello, I'm interested in Lot 12, Block A at Villas de Polanco.");
  eq(leadText(l7, null, "en"), "Hello, I'm interested in commercial lot L-7 at Villas de Polanco.");
});

test('leadUrl with number "50370000000": wa.me + encoded ES text for A-12, Ceiba', () => {
  withNumber("50370000000", () => {
    eq(leadUrl(a12, "ceiba", "es"), "https://wa.me/50370000000?text=" + encodeURIComponent(ES_CEIBA));
    eq(leadUrl(a12, "ceiba", "es"),
      "https://wa.me/50370000000?text=Hola%2C%20me%20interesa%20el%20Lote%2012%20del%20Pol%C3%ADgono%20A%20en%20Villas%20de%20Polanco%20(dise%C3%B1o%20Ceiba).");
    eq(leadUrl(l7, null, "en"), "https://wa.me/50370000000?text=" + encodeURIComponent("Hello, I'm interested in commercial lot L-7 at Villas de Polanco."));
  });
});

test("leadUrl with empty number → null (app copies the message instead)", () => {
  withNumber("", () => eq(leadUrl(a12, "ceiba", "es"), null));
  withNumber("   ", () => eq(leadUrl(a12, "ceiba", "es"), null));
});

test("leadUrl keeps only the digits of the configured number", () => {
  withNumber("+503 7000-0000", () => eq(leadUrl(a12, null, "es").startsWith("https://wa.me/50370000000?text="), true));
});
