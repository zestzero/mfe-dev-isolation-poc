// Caddy's internal CA is not installed into the system trust store.
// Rejecting TLS would hide a server that is actually answering.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

import { featurePlan, loadConfig, repoRoot } from "./lib/plan.mjs";

const root = repoRoot();
const args = process.argv.slice(2);
const httpOnly = args.includes("--http-only");
const requested = args.filter((arg) => arg !== "--http-only");
const plan = featurePlan(loadConfig(root));
const features = requested.length > 0 ? requested : ["feature1", "feature2"];

function targetsFor(name) {
  const feature = plan.find((item) => item.name === name);
  if (!feature) throw new Error(`unknown feature ${name}`);
  return [
    {
      name: `${name} shell`,
      url: `${feature.host.origin}/`,
      accept: (body) => body.includes('id="root"'),
    },
    ...feature.remotes.map((remote) => ({
      name: `${name} ${remote.id} remoteEntry`,
      url: remote.remoteEntryUrl,
      accept: (body) => body.length > 80 && !body.includes('id="root"'),
    })),
  ];
}

const failures = [];

for (const name of features) {
  for (const target of targetsFor(name)) {
    try {
      const response = await fetch(target.url);
      const body = await response.text();
      const ok = response.status === 200 && target.accept(body);
      const line = `${ok ? "ok" : "FAIL"} ${response.status} ${target.url} (${body.length} bytes)`;
      console.log(line);
      if (!ok) failures.push(`${target.name}: HTTP ${response.status}, ${body.length} bytes`);
    } catch (error) {
      console.log(`FAIL ${target.url} ${error}`);
      failures.push(`${target.name}: ${error}`);
    }
  }
}

if (!httpOnly && failures.length === 0) {
  const puppeteer = await import("puppeteer-core");
  const browser = await puppeteer.default.launch({
    executablePath: process.env.CHROME_PATH || "/usr/local/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--ignore-certificate-errors"],
  });
  try {
    for (const name of features) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      const url = `${plan.find((item) => item.name === name).host.origin}/`;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForSelector(`[data-feature="${name}"]`, { timeout: 20000 });
      await page.waitForSelector('[data-remote="remote-a"] [data-mark]', { timeout: 20000 });
      await page.waitForSelector('[data-remote="remote-b"] [data-mark]', { timeout: 20000 });
      const host = await page.$eval("[data-host]", (element) => element.textContent?.trim());
      const onA = await page.$eval(
        '[data-remote="remote-a"] [data-feature]',
        (element) => element.getAttribute("data-feature"),
      );
      const onB = await page.$eval(
        '[data-remote="remote-b"] [data-feature]',
        (element) => element.getAttribute("data-feature"),
      );
      const markA = await page.$eval(
        '[data-remote="remote-a"] [data-mark]',
        (element) => element.textContent?.trim(),
      );
      const markB = await page.$eval(
        '[data-remote="remote-b"] [data-mark]',
        (element) => element.textContent?.trim(),
      );
      const problems = [];
      if (host !== `shell.${name}.localhost`) problems.push(`host ${host}`);
      if (onA !== name) problems.push(`remote-a feature ${onA}`);
      if (onB !== name) problems.push(`remote-b feature ${onB}`);
      if (!markA?.includes("mark:")) problems.push(`remote-a mark ${markA}`);
      if (!markB?.includes("mark:")) problems.push(`remote-b mark ${markB}`);
      if (problems.length > 0) {
        failures.push(`${name} browser: ${problems.join("; ")}`);
        console.log(`FAIL browser ${url} ${problems.join("; ")}`);
        if (errors.length > 0) console.log(errors.slice(0, 8).join("\n"));
      } else {
        console.log(`ok browser ${url} host=${host} remote-a=${markA} remote-b=${markB}`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`verified ${features.join(", ")}`);
