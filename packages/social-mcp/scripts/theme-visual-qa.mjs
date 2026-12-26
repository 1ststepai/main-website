/**
 * Headless Playwright visual + contrast QA for PostPath desk themes.
 * Writes screenshots under /opt/cursor/artifacts/postpath-theme/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { clientApprovalPage } from "../src/clientPage.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "../test/helpers/selfServeDesk.js";

const OUT = "/opt/cursor/artifacts/postpath-theme";
mkdirSync(OUT, { recursive: true });

async function auditContrast(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const m = String(value).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    const lum = (rgb) => {
      const channel = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    };
    const ratio = (fg, bg) => {
      const L1 = lum(fg);
      const L2 = lum(bg);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    };
    const solidBg = (el) => {
      let node = el;
      while (node && node !== document.documentElement) {
        const styles = getComputedStyle(node);
        const bg = parse(styles.backgroundColor);
        if (bg && styles.backgroundColor !== "rgba(0, 0, 0, 0)" && styles.backgroundColor !== "transparent") {
          // Ignore near-transparent washes.
          const alpha = Number(/rgba?\([^)]+,\s*([0-9.]+)\)/.exec(styles.backgroundColor)?.[1] ?? 1);
          if (alpha >= 0.85) return bg;
        }
        node = node.parentElement;
      }
      return parse(getComputedStyle(document.body).backgroundColor) || [6, 9, 19];
    };
    const selectors = [
      "h1",
      "h2",
      "p",
      ".note",
      ".btn.yes",
      ".btn.no",
      ".btn.google",
      ".btn.glow",
      ".pill.on",
      ".pill.warn",
      ".pill.bad",
      ".badge.rec",
      "label",
      "th",
      "summary",
      ".nav a",
      ".theme-opt",
      ".error",
      ".ok",
      "a.brand",
      ".wordmark",
      ".account",
    ];
    const failures = [];
    for (const sel of selectors) {
      for (const el of [...document.querySelectorAll(sel)].slice(0, 8)) {
        const styles = getComputedStyle(el);
        if (styles.visibility === "hidden" || styles.display === "none" || Number(styles.opacity) < 0.5) continue;
        const fg = parse(styles.color);
        if (!fg) continue;
        const bg = solidBg(el);
        const r = ratio(fg, bg);
        const text = (el.innerText || el.value || sel).trim().replace(/\s+/g, " ").slice(0, 48);
        if (r < 4.5 && text) failures.push({ sel, text, ratio: Number(r.toFixed(2)), color: styles.color, background: `rgb(${bg.join(",")})` });
      }
    }
    return failures;
  });
}

async function shot(page, name) {
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

function cookieParts(cookie) {
  return cookie
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      return { name: part.slice(0, eq), value: part.slice(eq + 1) };
    })
    .filter((row) => row.name);
}

async function openWithTheme(browser, { base, theme, viewport, cookies = [] }) {
  const context = await browser.newContext({
    viewport,
    colorScheme: theme === "light" ? "light" : "dark",
  });
  await context.addCookies([{ name: "postpath_theme", value: theme, url: base }, ...cookies.map((c) => ({ ...c, url: base }))]);
  const page = await context.newPage();
  return { context, page };
}

async function run() {
  const port = 48651;
  const report = { consoleErrors: [], contrastFailures: [], screenshots: [], notes: [] };

  await withSelfServeDesk(
    {
      port,
      fetchImpl: googleLoginFetch({ email: "ada@example.com", name: "Ada" }),
      envExtra: { POSTPATH_PUBLIC_BASE_URL: `http://127.0.0.1:${port}` },
    },
    async ({ base, runtime, desk }) => {
      const { cookie } = await googleSignIn(base);
      const session = cookieParts(cookie);
      // Scope to the signed-in tenant engine.
      const tenants = runtime.tenants.listTenants?.() || [];
      const tenant = tenants.find((row) => /ada@example.com/i.test(row.email || "")) || tenants[0];
      const engine = runtime.engineForTenant?.(tenant?.id) || desk.rootEngine || null;
      const scoped = runtime.forTenant?.(tenant?.id) || runtime.getEngine?.(tenant?.id);
      const userEngine = scoped?.engine || scoped || engine;
      if (userEngine?.upsertProfile) await userEngine.upsertProfile({ id: "acme", name: "Acme Coffee" });
      if (userEngine?.createDraft) {
        await userEngine.createDraft({
          profile_id: "acme",
          platform: "facebook",
          caption: "Fresh roast drops Friday. Reply ROAST for the menu.",
        });
      } else if (userEngine?.store?.savePost) {
        userEngine.store.savePost({
          id: "draft-1",
          profile_id: "acme",
          platform: "facebook",
          caption: "Fresh roast drops Friday. Reply ROAST for the menu.",
          status: "draft",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      const clientHtml = clientApprovalPage({
        path: "/c/demo",
        formKey: "demo-form-key",
        clientName: "Sam",
        brandName: "Acme Coffee",
        item: {
          platform: "facebook",
          text: "Fresh roast drops Friday. Reply ROAST for the menu.",
          scheduled_at: "2099-12-25T15:00:00.000Z",
          content_type: { id: "text", label: "Text post" },
        },
        expiresAt: "2099-12-30T15:00:00.000Z",
      });

      const browser = await chromium.launch({ headless: true });
      try {
        for (const theme of ["light", "dark"]) {
          for (const viewport of [
            { name: "desktop", width: 1440, height: 900 },
            { name: "mobile", width: 375, height: 812 },
          ]) {
            const track = (page, route) => {
              page.on("console", (msg) => {
                if (msg.type() === "error") report.consoleErrors.push({ theme, viewport: viewport.name, route, text: msg.text() });
              });
              page.on("pageerror", (err) => report.consoleErrors.push({ theme, viewport: viewport.name, route, text: String(err) }));
            };

            // Sign-in (signed out)
            {
              const { context, page } = await openWithTheme(browser, { base, theme, viewport });
              track(page, "signin");
              await page.goto(`${base}/workspace`, { waitUntil: "networkidle" });
              if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
                throw new Error(`signin theme mismatch`);
              }
              const failures = await auditContrast(page);
              if (failures.length) report.contrastFailures.push({ theme, viewport: viewport.name, route: "signin", failures });
              report.screenshots.push(await shot(page, `${theme}-${viewport.name}-signin`));
              await context.close();
            }

            const routes = [
              ["command-center", "/?tab=command-center"],
              ["calendar", "/?tab=calendar"],
              ["queue", "/?tab=queue"],
              ["socials", "/?tab=socials"],
              ["settings", "/?tab=settings"],
            ];
            const { context, page } = await openWithTheme(browser, { base, theme, viewport, cookies: session });
            for (const [label, path] of routes) {
              track(page, label);
              await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
              const attr = await page.locator("html").getAttribute("data-theme");
              if (attr !== theme) throw new Error(`${label} theme mismatch: ${attr}`);
              // Open account menu once on settings to capture toggle.
              if (label === "settings") {
                await page.locator("details.menu.me > summary").click().catch(() => {});
              }
              const failures = await auditContrast(page);
              if (failures.length) report.contrastFailures.push({ theme, viewport: viewport.name, route: label, failures });
              report.screenshots.push(await shot(page, `${theme}-${viewport.name}-${label}`));
            }
            await context.close();

            // Client approve via same-origin fulfill so fonts/CSP/cookies behave like production.
            {
              const { context, page } = await openWithTheme(browser, { base, theme, viewport });
              track(page, "client-approve");
              const html = clientHtml.replace(/data-theme="(?:light|dark|system)"/, `data-theme="${theme}"`);
              await page.route("**/__theme_client_approve__", async (route) => {
                await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
              });
              await page.goto(`${base}/__theme_client_approve__`, { waitUntil: "networkidle" });
              const failures = await auditContrast(page);
              if (failures.length) report.contrastFailures.push({ theme, viewport: viewport.name, route: "client-approve", failures });
              report.screenshots.push(await shot(page, `${theme}-${viewport.name}-client-approve`));
              await context.close();
            }
          }
        }
      } finally {
        await browser.close();
      }
    },
  );

  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify(
      {
        screenshots: report.screenshots.length,
        contrastFailures: report.contrastFailures.length,
        consoleErrors: report.consoleErrors.length,
        sampleFailures: report.contrastFailures.slice(0, 8),
        sampleErrors: report.consoleErrors.slice(0, 8),
      },
      null,
      2,
    ),
  );
  if (report.contrastFailures.length || report.consoleErrors.length) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
