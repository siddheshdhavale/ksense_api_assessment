const fs = require("fs");
const SUBMIT_URL = "https://assessment.ksensetech.com/api/submit-assessment";
const API_KEY = "ak_c9db27f9eac3015fb91aedae544acb1b7f95d9b819cfffb8";

// ---- helpers ----
const uniq = (arr) => [...new Set(arr.filter(Boolean))];

function parseBP(bp) {
  if (typeof bp !== "string") return { ok: false };
  const m = bp.match(/^\s*(\d{2,3})\s*\/\s*(\d{2,3})\s*$/);
  if (!m) return { ok: false };
  return { ok: true, systolic: +m[1], diastolic: +m[2] };
}

function includesAny(text, needles) {
  const s = String(text || "").toLowerCase();
  return needles.some((n) => s.includes(n));
}

function isFever(p) {
  // keep mild fevers too
  return Number.isFinite(p.temperature) && p.temperature >= 99.5;
}

function isHighRisk(p) {
  const ageHigh = Number.isFinite(p.age) && p.age >= 60; // lowered threshold
  const bp = parseBP(p.blood_pressure);
  const bpHigh = bp.ok && (bp.systolic >= 140 || bp.diastolic >= 90); // moderate high BP
  const dxHigh = includesAny(p.diagnosis, [
    "hypertension",
    "diabetes",
    "cardio",
    "stroke",
    "heart",
    "renal",
    "failure",
  ]);
  return ageHigh || bpHigh || dxHigh;
}

function isBad(val) {
  return (
    val === undefined ||
    val === null ||
    (typeof val === "string" && val.trim() === "")
  );
}

function hasDataQualityIssue(p) {
  if (isBad(p.patient_id)) return true;
  if (!Number.isFinite(p.age) || p.age < 0 || p.age > 120) return true;
  if (isBad(p.gender) || !/^[MF]$/i.test(String(p.gender))) return true;

  // temperature sanity band (Fahrenheit)
  if (
    !Number.isFinite(p.temperature) ||
    p.temperature < 90 ||
    p.temperature > 110
  )
    return true;

  const bp = parseBP(p.blood_pressure);
  if (!bp.ok) return true;

  if (isBad(p.diagnosis) || /^n\/?a$/i.test(String(p.diagnosis))) return true;

  return false;
}

// ---- main ----
(async () => {
  const raw = fs.readFileSync("patients_all.json", "utf-8");
  const patients = JSON.parse(raw);

  const highRisk = [];
  const fever = [];
  const dataQuality = [];

  for (const p of patients) {
    const id = p?.patient_id;
    if (!id) continue;
    if (isHighRisk(p)) highRisk.push(id);
    if (isFever(p)) fever.push(id);
    if (hasDataQualityIssue(p)) dataQuality.push(id);
  }

  const payload = {
    high_risk_patients: uniq(highRisk),
    fever_patients: uniq(fever),
    data_quality_issues: uniq(dataQuality),
  };

  fs.writeFileSync("submission.json", JSON.stringify(payload, null, 2));
  console.log("Built payload:");
  console.log(JSON.stringify(payload, null, 2));

  if (process.argv.includes("--submit")) {
    console.log("\nSubmitting...");
    const res = await fetch(SUBMIT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": API_KEY,
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Submit failed: HTTP ${res.status} ${text}`);
    console.log("Submit response:");
    console.log(text);
  } else {
    console.log(
      "\n(Dry run) Saved to submission.json — run with --submit to POST."
    );
  }
})().catch((err) => {
  console.error("FAILED:", err?.message || err);
  process.exit(1);
});
