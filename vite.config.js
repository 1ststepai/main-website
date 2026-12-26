import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { firststepLogoPlugin } from "./src/brand/logo.js";
import { AI_GUIDES, cursorInstallLink } from "./packages/social-mcp/src/aiGuides.js";
import { writeRoadmapArtifacts } from "./scripts/postpath-roadmap.mjs";
import { applyHelpHtml, loadHelpKnowledgeBase, writeHelpKnowledgeBase } from "./scripts/postpath-help.mjs";

const repoRoot = dirname(fileURLToPath(import.meta.url));

const courseArticleChrome = {
  name: "course-article-chrome",
  transformIndexHtml: {
    order: "pre",
    handler(html, ctx) {
      const file = `${ctx?.path || ""} ${ctx?.filename || ""}`;
      if (!/how-to-start-using-ai-in-your-small-business|ai-for-business-privacy-and-checking-answers/.test(file)) {
        return html;
      }
      const header = readFileSync(join(repoRoot, "src/partials/course-article-header.html"), "utf8").trim();
      const footer = readFileSync(join(repoRoot, "src/partials/course-article-footer.html"), "utf8").trim();
      return html
        .replace("<!--course-article-chrome:header-->", header)
        .replace("<!--course-article-chrome:footer-->", footer);
    },
  },
};

const postpathLegalChrome = {
  name: "postpath-legal-chrome",
  transformIndexHtml: {
    order: "pre",
    handler(html, ctx) {
      const file = `${ctx?.path || ""} ${ctx?.filename || ""}`;
      if (!/postpath\/(privacy|terms|data-deletion)/.test(file)) return html;
      const header = readFileSync(join(repoRoot, "src/partials/postpath-legal-header.html"), "utf8").trim();
      const footer = readFileSync(join(repoRoot, "src/partials/postpath-legal-footer.html"), "utf8").trim();
      return html
        .replace("<!--postpath-legal:header-->", header)
        .replace("<!--postpath-legal:footer-->", footer);
    },
  },
};

/** The same steps the workspace shows on its Connect AI tab, so the public guide cannot drift from the app. */
function postpathAiGuides() {
  const words = (step) => step.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  return AI_GUIDES.map((app) => `<section class="panel ai-guide" id="${app.id}">
      <h3><img src="/assets/postpath/mcp/${app.id === "chatgpt" ? "openai" : app.id}.svg" width="26" height="26" alt="" />${app.name}</h3>
      <ol>${app.steps.map((step) => `<li>${words(step)}</li>`).join("")}</ol>
      ${app.id === "cursor" ? `<p><a class="btn" href="${cursorInstallLink("https://mcp.postpath.dev/mcp")}">Add to Cursor</a></p>` : ""}
      <p class="fine">${app.note} <a href="${app.help}" target="_blank" rel="noopener noreferrer">See ${app.name}'s own guide</a></p>
    </section>`).join("\n");
}

const postpathSharedChrome = {
  name: "postpath-shared-chrome",
  transformIndexHtml: {
    order: "pre",
    handler(html, ctx) {
      const file = `${ctx?.path || ""} ${ctx?.filename || ""}`;
      if (!/postpath\//.test(file)) return html;
      const faq = readFileSync(join(repoRoot, "src/partials/postpath-faq.html"), "utf8").trim();
      const tools = readFileSync(join(repoRoot, "src/partials/postpath-mcp-tools.html"), "utf8").trim();
      const footer = readFileSync(join(repoRoot, "src/partials/postpath-site-footer.html"), "utf8").trim();
      const nav = readFileSync(join(repoRoot, "src/partials/postpath-primary-nav.html"), "utf8").trim();
      const withChrome = html
        .replace("<!--postpath:faq-->", faq)
        .replace("<!--postpath:mcp-tools-->", tools)
        .replace("<!--postpath:primary-nav-->", nav)
        .replace("<!--postpath:site-footer-->", footer)
        .replace("<!--postpath:ai-guides-->", postpathAiGuides);
      if (/postpath\/roadmap/.test(file)) {
        return withChrome.replace(
          '<a href="/roadmap" data-roadmap-link>Roadmap</a>',
          '<a href="/roadmap" data-roadmap-link aria-current="page">Roadmap</a>',
        );
      }
      return /postpath\/help/.test(file) ? applyHelpHtml(withChrome, loadHelpKnowledgeBase()) : withChrome;
    },
  },
};

const motion = {
  name: "firststep-motion",
  transformIndexHtml: {
    order: "pre",
    handler(html, ctx) {
      const file = `${ctx?.path || ""} ${ctx?.filename || ""}`;
      if (file.includes("/admin/") || file.includes("\\admin\\")) return html;
      if (html.includes('name="firststep-no-motion"')) return html;
      if (!html.includes('data-fsai-motion')) {
        html = html.replace(
          "</head>",
          '  <link rel="stylesheet" href="/src/motion.css" />\n  <script data-fsai-motion>try{if(!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.classList.add("motion")}catch(e){}</script>\n</head>'
        );
      }
      if (!html.includes('src="/src/motion.js"')) {
        html = html.replace("</body>", '  <script type="module" src="/src/motion.js"></script>\n</body>');
      }
      return html;
    },
  },
};

const siteAnalytics = {
  name: "firststep-site-analytics",
  transformIndexHtml: {
    order: "pre",
    handler(html) {
      if (html.includes('name="firststep-no-site-analytics"')) return html;
      if (html.includes('src="/src/site-analytics.js"')) return html;
      return html.replace(
        "</body>",
        '  <script type="module" src="/src/site-analytics.js"></script>\n</body>'
      );
    },
  },
};

function serveExactIndexPaths(server) {
  const routes = new Set(["/blog/how-to-start-using-ai-in-your-small-business","/blog/how-to-start-using-ai-in-your-small-business/","/blog/ai-for-business-privacy-and-checking-answers","/blog/ai-for-business-privacy-and-checking-answers/", "/course", "/course/", "/course/library", "/course/library/", "/card", "/card/", "/blog", "/blog/", "/about", "/about/", "/blog/what-is-a-bottleneck-audit", "/blog/what-is-a-bottleneck-audit/", "/blog/agency-vs-freelancer-vs-diy", "/blog/agency-vs-freelancer-vs-diy/", "/blog/gohighlevel-automation-cost", "/blog/gohighlevel-automation-cost/", "/blog/automation-for-insurance-agencies", "/blog/automation-for-insurance-agencies/", "/blog/automation-for-real-estate-brokerages", "/blog/automation-for-real-estate-brokerages/", "/blog/follow-up-every-lead-faster", "/blog/follow-up-every-lead-faster/", "/blog/how-to-choose-a-web-designer", "/blog/how-to-choose-a-web-designer/", "/blog/why-pay-for-an-ai-course-when-chatgpt-is-free", "/blog/why-pay-for-an-ai-course-when-chatgpt-is-free/", "/os", "/pricing", "/pricing/", "/work", "/work/", "/tools", "/tools/auto-model-router", "/tools/1ststep-os-audit", "/tools/1ststep-os", "/work/lyons-life-demo", "/work/lyons-life-demo/", "/work/universal-relocations", "/work/universal-relocations/", "/postpath/docs", "/postpath/docs/", "/postpath/developers", "/postpath/developers/", "/postpath/about", "/postpath/about/", "/postpath/pricing", "/postpath/pricing/", "/postpath/guide", "/postpath/guide/", "/postpath/help", "/postpath/help/", "/postpath/proof", "/postpath/proof/", "/postpath/roadmap", "/postpath/roadmap/", "/postpath/privacy", "/postpath/privacy/", "/postpath/terms", "/postpath/terms/", "/postpath/data-deletion", "/postpath/data-deletion/"]);
  const postpathHosts = new Set(["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]);
  const postpathHostPages = {
    "/about": "/postpath/about/index.html",
    "/about/": "/postpath/about/index.html",
    "/pricing": "/postpath/pricing/index.html",
    "/pricing/": "/postpath/pricing/index.html",
    "/guide": "/postpath/guide/index.html",
    "/guide/": "/postpath/guide/index.html",
    "/help": "/postpath/help/index.html",
    "/help/": "/postpath/help/index.html",
    "/help-articles.json": "/postpath/help-articles.json",
    "/proof": "/postpath/proof/index.html",
    "/proof/": "/postpath/proof/index.html",
    "/roadmap": "/postpath/roadmap/index.html",
    "/roadmap/": "/postpath/roadmap/index.html",
    "/roadmap-data.json": "/postpath/roadmap-data.json",
    "/start": "/postpath/guide/index.html",
    "/start/": "/postpath/guide/index.html",
    "/docs": "/postpath/docs/index.html",
    "/docs/": "/postpath/docs/index.html",
    "/developers": "/postpath/developers/index.html",
    "/developers/": "/postpath/developers/index.html",
    "/privacy": "/postpath/privacy/index.html",
    "/privacy/": "/postpath/privacy/index.html",
    "/data-deletion": "/postpath/data-deletion/index.html",
    "/data-deletion/": "/postpath/data-deletion/index.html",
    "/terms": "/postpath/terms/index.html",
    "/terms/": "/postpath/terms/index.html",
  };
  server.middlewares.use((request, _response, next) => {
    const url = request.url || "";
    const path = url.split("?")[0];
    const host = String(request.headers.host || "").split(":")[0].toLowerCase();
    if (postpathHosts.has(host) && postpathHostPages[path]) {
      request.url = url.replace(path, postpathHostPages[path]);
      next();
      return;
    }
    if (routes.has(path)) {
      const clean = path.endsWith("/") ? path.slice(0, -1) : path;
      request.url = url.replace(path, `${clean}/index.html`);
    }
    next();
  });
}

export default defineConfig({
  define: { __FOUNDRY_RD__: JSON.stringify(process.env.VERCEL_ENV !== "production") },
  plugins: [react(), courseArticleChrome, postpathLegalChrome, postpathSharedChrome, firststepLogoPlugin(), siteAnalytics, motion, {
    name: "postpath-roadmap-build",
    buildStart() { writeRoadmapArtifacts(); writeHelpKnowledgeBase(); },
    configureServer() { writeRoadmapArtifacts(); writeHelpKnowledgeBase(); },
  }, {
    name: "firststep-exact-index-paths",
    configureServer: serveExactIndexPaths,
    configurePreviewServer: serveExactIndexPaths,
  }],
  optimizeDeps: {
    entries: ["index.html"],
  },
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        course: "course/index.html",
        courseLibrary: "course/library/index.html",
        card: "card/index.html",
        blog0: "blog/index.html",
        blog1: "blog/follow-up-every-lead-faster/index.html",
        blog2: "blog/how-to-choose-a-web-designer/index.html",
        blog4: "blog/how-to-start-using-ai-in-your-small-business/index.html",
        blog5: "blog/ai-for-business-privacy-and-checking-answers/index.html",
        blog3: "blog/why-pay-for-an-ai-course-when-chatgpt-is-free/index.html",
        aiSearch0: "about/index.html",
        aiSearch1: "blog/what-is-a-bottleneck-audit/index.html",
        aiSearch2: "blog/agency-vs-freelancer-vs-diy/index.html",
        aiSearch3: "blog/gohighlevel-automation-cost/index.html",
        aiSearch4: "blog/automation-for-insurance-agencies/index.html",
        aiSearch5: "blog/automation-for-real-estate-brokerages/index.html",
        foundry: "foundry/index.html",
        os: "os/index.html",
        postpath: "postpath/index.html",
        postpathDocs: "postpath/docs/index.html",
        postpathDevelopers: "postpath/developers/index.html",
        postpathAbout: "postpath/about/index.html",
        postpathPricing: "postpath/pricing/index.html",
        postpathGuide: "postpath/guide/index.html",
        postpathHelp: "postpath/help/index.html",
        postpathProof: "postpath/proof/index.html",
        postpathRoadmap: "postpath/roadmap/index.html",
        postpathPrivacy: "postpath/privacy/index.html",
        postpathTerms: "postpath/terms/index.html",
        postpathDataDeletion: "postpath/data-deletion/index.html",
        journey: "journey/index.html",
        book: "book/index.html",
        pricing: "pricing/index.html",
        work: "work/index.html",
        bookingConfirmed: "book/confirmed/index.html",
        fitCheck: "fit-check/index.html",
        outgrownWebsiteCampaign: "campaigns/outgrown-website/index.html",
        morrisCountyFreeWebsiteCampaign: "campaigns/morris-county-free-website/index.html",
        appIdeaViabilityChecker: "app-idea-viability-checker.html",
        adminStudio: "admin/index.html",
        startupLaunchChecker: "startup-launch-checker/index.html",
        tools: "tools/index.html",
        autoModelRouter: "tools/auto-model-router/index.html",
        osAudit: "tools/1ststep-os-audit/index.html",
        osFoundation: "tools/1ststep-os/index.html",
        appBuilds: "services/app-builds.html",
        mvpBuilds: "services/mvp-builds.html",
        websites: "services/websites.html",
        revenueSystems: "services/revenue-systems.html",
        internalTools: "services/internal-tools.html",
        privacy: "privacy.html",
        terms: "terms.html",
        notFound: "404.html",
      },
    },
  },
});
