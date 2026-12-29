#!/usr/bin/env node
// Point the GitHub Pages build at a CaptionCut YouTube API server.
//
//   node scripts/point-pages-at-api.mjs https://captioncut-yourname.b4a.run
//
// Steps:
//   1. check <url>/api/health returns {"ok": true},
//   2. create or update the GitHub repository variable YOUTUBE_API_BASE,
//   3. run the "Deploy to GitHub Pages" workflow on main and wait for it,
//   4. check that the live Pages JavaScript contains the new API URL.
//
// Needs GITHUB_TOKEN in the environment. GITHUB_REPO overrides the repo.

const repo = process.env.GITHUB_REPO || "owenmtoth-netizen/captioncut";
const token = (process.env.GITHUB_TOKEN || "").trim();
const rawUrl = (process.argv[2] || "").trim();
const force = process.argv.includes("--force");

if (!token) {
  console.error("GITHUB_TOKEN is not set.");
  process.exit(1);
}
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(rawUrl.replace(/\/+$/, ""))) {
  console.error("Usage: node scripts/point-pages-at-api.mjs https://<api-host>");
  process.exit(1);
}
const apiBase = rawUrl.replace(/\/+$/, "");

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
  "X-GitHub-Api-Version": "2022-11-28",
};

async function gh(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function checkHealth() {
  try {
    const response = await fetch(`${apiBase}/api/health`, { signal: AbortSignal.timeout(90_000) });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: response.ok && json?.ok === true, status: response.status, body: text.slice(0, 200) };
  } catch (error) {
    return { ok: false, status: 0, body: String(error) };
  }
}

const health = await checkHealth();
console.log("Health:", health.status, health.body);
if (!health.ok && !force) {
  console.error("The API is not healthy. Fix it first, or pass --force to set the URL anyway.");
  process.exit(1);
}

const variable = await gh("PUT", `/repos/${repo}/actions/variables/YOUTUBE_API_BASE`, { name: "YOUTUBE_API_BASE", value: apiBase });
if (variable.status === 201 || variable.status === 204) {
  console.log("Updated repository variable YOUTUBE_API_BASE =", apiBase);
} else if (variable.status === 404) {
  const created = await gh("POST", `/repos/${repo}/actions/variables`, { name: "YOUTUBE_API_BASE", value: apiBase });
  if (created.status !== 201) {
    console.error("Could not create YOUTUBE_API_BASE:", created.status, created.text.slice(0, 300));
    process.exit(1);
  }
  console.log("Created repository variable YOUTUBE_API_BASE =", apiBase);
} else {
  console.error("Could not update YOUTUBE_API_BASE:", variable.status, variable.text.slice(0, 300));
  process.exit(1);
}

const workflow = await gh("GET", `/repos/${repo}/actions/workflows/deploy-pages.yml`);
if (workflow.status !== 200) {
  console.error("Could not read the Pages workflow:", workflow.status, workflow.text.slice(0, 200));
  process.exit(1);
}
const dispatch = await gh("POST", `/repos/${repo}/actions/workflows/deploy-pages.yml/dispatches`, { ref: "main" });
if (dispatch.status !== 204) {
  console.error("Could not start the Pages workflow:", dispatch.status, dispatch.text.slice(0, 300));
  process.exit(1);
}
console.log("Started the Deploy to GitHub Pages workflow ...");

let run = null;
for (let i = 0; i < 24 && !run; i += 1) {
  await new Promise((r) => setTimeout(r, 5000));
  const runs = await gh("GET", `/repos/${repo}/actions/workflows/deploy-pages.yml/runs?event=workflow_dispatch&per_page=3`);
  run = runs.json?.workflow_runs?.find((r) => r.status !== "completed") || runs.json?.workflow_runs?.[0] || null;
}
if (!run) {
  console.error("The Pages workflow did not start.");
  process.exit(1);
}
console.log("Pages run", run.run_number, "is", run.status);

for (let i = 0; i < 30; i += 1) {
  if (run.status === "completed") break;
  await new Promise((r) => setTimeout(r, 8000));
  const fresh = await gh("GET", `/repos/${repo}/actions/runs/${run.id}`);
  run = fresh.json || run;
}
console.log("Pages run", run.run_number, "finished:", run.conclusion);
if (run.conclusion !== "success") {
  console.error("The Pages workflow failed. Open", run.html_url);
  process.exit(1);
}

await new Promise((r) => setTimeout(r, 6000));
const pageUrl = `https://${repo.split("/")[0]}.github.io/${repo.split("/")[1]}/`;
const html = await (await fetch(pageUrl)).text();
const asset = html.match(/assets\/index-[^"]+\.js/)?.[0];
if (!asset) {
  console.error("Could not find the JavaScript asset on", pageUrl);
  process.exit(1);
}
const js = await (await fetch(new URL(asset, pageUrl))).text();
const found = js.includes(apiBase);
console.log("Live site", pageUrl, "uses", apiBase, ":", found ? "YES" : "NO");
process.exit(found ? 0 : 1);
