/**
 * Renders the PostPath raster icons from the vector masters in public/assets/postpath
 * and syncs the shared files into packages/social-mcp so both hosts show one mark.
 *
 * Usage: node tools/visual-renders/render-postpath-brand.mjs   (needs `playwright`)
 */
import { chromium } from "playwright";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const site = path.join(root, "public/assets/postpath");
const deskPublic = path.join(root, "packages/social-mcp/src/desk/public");
const read = (name) => readFileSync(path.join(site, name), "utf8");

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

async function render(svg, size) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const uri = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setContent(`<body style="margin:0"><img src="${uri}" width="${size}" height="${size}" style="display:block"></body>`);
  await page.waitForFunction(() => document.images[0].complete);
  const png = await page.screenshot({ omitBackground: true, type: "png" });
  await page.close();
  return png;
}

function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const at = 6 + index * 16;
    header.writeUInt8(size, at);
    header.writeUInt8(size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

const tile = read("postpath-mark-on-dark.svg");
const favicon = read("postpath-favicon.svg");
// iOS applies its own corner mask, so the touch icon has to be full bleed.
const fullBleed = tile.replace(/ rx="29"/g, "").replace(/ {2}<rect x="\.5"[^>]*\/>\n/, "");

writeFileSync(path.join(site, "postpath-mark-512.png"), await render(tile, 512));
writeFileSync(path.join(site, "postpath-touch-180.png"), await render(fullBleed, 180));
writeFileSync(path.join(site, "postpath-favicon-32.png"), await render(favicon, 32));

const icoImages = [];
for (const size of [16, 32, 48]) icoImages.push({ size, png: await render(favicon, size) });
writeFileSync(path.join(deskPublic, "favicon.ico"), ico(icoImages));

for (const name of ["postpath-mark.svg", "postpath-favicon.svg", "postpath-touch-180.png"]) {
  copyFileSync(path.join(site, name), path.join(deskPublic, "assets", name));
}

await browser.close();
