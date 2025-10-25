// fetchAll.js — Node 18+
// Run: node fetchAll.js
const fs = require("fs");

const API_URL = "https://assessment.ksensetech.com/api/patients";
const API_KEY = "ak_c9db27f9eac3015fb91aedae544acb1b7f95d9b819cfffb8";
const LIMIT = 5;

const PAGE_DELAY_MS = 1200; // waiting between pages
const MAX_RETRIES = 10;
const MIN_BACKOFF_MS = 1500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function parseRetryAfter(res) {
  const hdr = res.headers.get("retry-after");
  if (hdr && Number(hdr) > 0) return Number(hdr) * 1000;
  try {
    const body = await res.clone().json();
    if (body && Number(body.retry_after) > 0)
      return Number(body.retry_after) * 1000;
  } catch {}
  return null;
}

async function getPageWithRetry(page) {
  const url = `${API_URL}?page=${page}&limit=${LIMIT}`;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(url, {
      headers: {
        "x-api-key": API_KEY,
        Accept: "application/json",
        "User-Agent": "ksense-assessment-client",
      },
    });

    // Normal success path
    if (res.ok) {
      const json = await res.json();
      return { status: res.status, json };
    }

    if (res.status === 429 || res.status >= 500) {
      const suggested = await parseRetryAfter(res);
      const backoff = Math.max(
        MIN_BACKOFF_MS,
        suggested ?? PAGE_DELAY_MS * attempt
      );
      console.warn(
        `Page ${page}: HTTP ${
          res.status
        } — retry ${attempt}/${MAX_RETRIES} in ${Math.round(backoff / 1000)}s`
      );
      await sleep(backoff);
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${body}`);
  }
  throw new Error(`Page ${page}: exceeded ${MAX_RETRIES} retries`);
}

(async () => {
  // Fetching page 1 and PRINTing it to check
  const firstResp = await getPageWithRetry(1);
  console.log(
    "First page raw (status, keys):",
    firstResp.status,
    Object.keys(firstResp.json || {})
  );
  // surfacing error wrapper message
  if (firstResp.json?.error || firstResp.json?.message) {
    console.log("Server said:", firstResp.json);
  }

  // snape validation early stage
  const first = firstResp.json;
  if (!first || !Array.isArray(first.data) || !first.pagination) {
    throw new Error(
      "Unexpected response for page 1 — no data/pagination. This often means temporary rate limiting. Please wait ~30s and run again."
    );
  }

  const totalPages = Number(first.pagination.totalPages ?? 1);
  const all = [...first.data];
  console.log(
    `Total pages: ${totalPages} (server limit=${first.pagination.limit})`
  );
  console.log(`Fetched page 1/${totalPages} — total so far: ${all.length}`);

  // looping rest pages
  for (let p = 2; p <= totalPages; p++) {
    await sleep(PAGE_DELAY_MS);
    const resp = await getPageWithRetry(p);
    if (!resp.json || !Array.isArray(resp.json.data)) {
      console.warn(`Page ${p}: unexpected response shape; skipping`);
      continue;
    }
    all.push(...resp.json.data);
    console.log(
      `Fetched page ${p}/${totalPages} — total so far: ${all.length}`
    );
  }

  fs.writeFileSync("patients_all.json", JSON.stringify(all, null, 2));
  console.log(`✅ Saved ${all.length} patients to patients_all.json`);
})().catch((err) => {
  console.error("FAILED:", err?.message || err);
  process.exit(1);
});
