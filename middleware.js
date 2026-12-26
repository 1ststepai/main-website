const POSTPATH_HOSTS = new Set([
  "postpath.dev",
  "www.postpath.dev",
  "postpath.1ststep.ai",
]);

export const POSTPATH_HOST_REWRITES = {
  "/": "/postpath/index.html",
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
  "/llms.txt": "/postpath/llms.txt",
  "/llms-full.txt": "/postpath/llms-full.txt",
  "/sitemap.xml": "/postpath/sitemap.xml",
  "/robots.txt": "/postpath/robots.txt",
  "/server.json": "/postpath/server.json",
};

function postpathHostname(host) {
  return String(host || "")
    .split(":")[0]
    .toLowerCase();
}

export function postpathRewriteDestination(host, pathname) {
  const hostname = postpathHostname(host);
  if (!POSTPATH_HOSTS.has(hostname)) return null;
  return POSTPATH_HOST_REWRITES[pathname] || null;
}

export function postpathAdminNotFound(host, pathname) {
  if (!POSTPATH_HOSTS.has(postpathHostname(host))) return false;
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export default function middleware(request) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (postpathAdminNotFound(host, url.pathname)) {
    return new Response(
      "<!doctype html><html lang=\"en\"><head><meta charset=\"UTF-8\" /><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" /><meta name=\"robots\" content=\"noindex,nofollow\" /><title>Page not found | PostPath</title><link rel=\"stylesheet\" href=\"/postpath/postpath.css\" /></head><body><main class=\"legal-main wrap\"><p class=\"eyebrow\">404</p><h1>This page isn’t here.</h1><p>PostPath does not have an admin page on this site.</p><p><a class=\"btn\" href=\"/\">Back to PostPath</a></p></main></body></html>",
      {
        status: 404,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-robots-tag": "noindex, nofollow",
        },
      },
    );
  }
  const destination = postpathRewriteDestination(host, url.pathname);
  if (!destination) return;

  const rewritten = new URL(destination, url.origin);
  rewritten.search = url.search;
  return new Response(null, {
    headers: {
      "x-middleware-rewrite": rewritten.toString(),
    },
  });
}

export const config = {
  matcher: [
    "/",
    "/about",
    "/about/",
    "/pricing",
    "/pricing/",
    "/guide",
    "/guide/",
    "/help",
    "/help/",
    "/help-articles.json",
    "/proof",
    "/proof/",
    "/roadmap",
    "/roadmap/",
    "/roadmap-data.json",
    "/start",
    "/start/",
    "/docs",
    "/docs/",
    "/developers",
    "/developers/",
    "/privacy",
    "/privacy/",
    "/data-deletion",
    "/data-deletion/",
    "/terms",
    "/terms/",
    "/admin",
    "/admin/:path*",
    "/llms.txt",
    "/llms-full.txt",
    "/sitemap.xml",
    "/robots.txt",
    "/server.json",
  ],
};
