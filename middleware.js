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
  "/docs": "/postpath/docs/index.html",
  "/docs/": "/postpath/docs/index.html",
  "/developers": "/postpath/developers/index.html",
  "/developers/": "/postpath/developers/index.html",
  "/privacy": "/postpath/privacy/index.html",
  "/privacy/": "/postpath/privacy/index.html",
  "/terms": "/postpath/terms/index.html",
  "/terms/": "/postpath/terms/index.html",
  "/llms.txt": "/postpath/llms.txt",
  "/llms-full.txt": "/postpath/llms-full.txt",
  "/sitemap.xml": "/postpath/sitemap.xml",
  "/robots.txt": "/postpath/robots.txt",
  "/server.json": "/postpath/server.json",
};

export function postpathRewriteDestination(host, pathname) {
  const hostname = String(host || "")
    .split(":")[0]
    .toLowerCase();
  if (!POSTPATH_HOSTS.has(hostname)) return null;
  return POSTPATH_HOST_REWRITES[pathname] || null;
}

export default function middleware(request) {
  const url = new URL(request.url);
  const destination = postpathRewriteDestination(
    request.headers.get("host"),
    url.pathname,
  );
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
    "/docs",
    "/docs/",
    "/developers",
    "/developers/",
    "/privacy",
    "/privacy/",
    "/terms",
    "/terms/",
    "/llms.txt",
    "/llms-full.txt",
    "/sitemap.xml",
    "/robots.txt",
    "/server.json",
  ],
};
