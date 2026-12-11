// Tiny browser test harness: test(name, fn), assertions, and a PASS/FAIL summary
// printed into the page so it can be read as text.
const tests = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

export class AssertionError extends Error {}

export function assert(cond, msg = "assertion failed") {
  if (!cond) throw new AssertionError(msg);
}

export function eq(actual, expected, msg = "") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new AssertionError(`${msg} expected ${e}, got ${a}`.trim());
}

export function near(actual, expected, tol = 1e-6, msg = "") {
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new AssertionError(`${msg} expected ${expected} ±${tol}, got ${actual}`.trim());
  }
}

export async function run(files) {
  const out = document.getElementById("results");
  const summary = document.getElementById("summary");
  const loadErrors = [];
  for (const f of files) {
    try {
      await import(f);
    } catch (err) {
      loadErrors.push({ name: `load ${f}`, err });
    }
  }
  let pass = 0;
  let fail = 0;
  const line = (ok, name, detail) => {
    const li = document.createElement("li");
    li.className = ok ? "pass" : "fail";
    li.textContent = `${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`;
    out.appendChild(li);
  };
  for (const { name, err } of loadErrors) {
    fail++;
    line(false, name, String(err && err.message || err));
  }
  for (const t of tests) {
    try {
      await t.fn();
      pass++;
      line(true, t.name);
    } catch (err) {
      fail++;
      line(false, t.name, String(err && err.message || err));
    }
  }
  summary.textContent = `PASS ${pass} / FAIL ${fail}`;
  summary.className = fail ? "fail" : "pass";
  document.title = `${fail ? "FAIL" : "PASS"} ${pass}/${pass + fail}`;
}
