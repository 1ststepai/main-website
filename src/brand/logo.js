export const LOGO_SRC = "/assets/firststep-logo.webp";
export const LOGO_SRC_2X = "/assets/firststep-logo@2x.webp";
export const LOGO_WIDTH = 87;
export const LOGO_HEIGHT = 72;

const ATTR = (name) => new RegExp(`\\b${name}="([^"]*)"`);

function readAttr(attrs, name) {
  const match = attrs.match(ATTR(name));
  return match ? match[1] : undefined;
}

function leftoverAttrs(attrs) {
  return attrs
    .replace(/\bdata-fsai-logo\b/g, "")
    .replace(ATTR("class"), "")
    .replace(ATTR("alt"), "")
    .replace(ATTR("width"), "")
    .replace(ATTR("height"), "")
    .replace(ATTR("src"), "")
    .replace(ATTR("srcset"), "")
    .replace(ATTR("decoding"), "")
    .replace(/\s+/g, " ")
    .trim();
}

export function logoImg({
  className,
  alt = "",
  width,
  height,
  decoding = "async",
  extra = "",
} = {}) {
  const parts = [
    `src="${LOGO_SRC}"`,
    `srcset="${LOGO_SRC} 1x, ${LOGO_SRC_2X} 2x"`,
    className ? `class="${className}"` : "",
    `width="${width || LOGO_WIDTH}"`,
    `height="${height || LOGO_HEIGHT}"`,
    `alt="${alt}"`,
    decoding ? `decoding="${decoding}"` : "",
    extra.trim(),
  ].filter(Boolean);
  return `<img ${parts.join(" ")} />`;
}

const MARK_RE = /<img\b([^>]*?)\bdata-fsai-logo\b([^>/]*)\/?\s*>/gi;
const PNG_RE = /<img\b([^>]*?)\bsrc="\/assets\/firststep-logo-transparent-cleaned\.png"([^>]*)\/?\s*>/gi;

function replaceMark(_full, pre, post) {
  const attrs = `${pre} ${post}`;
  return logoImg({
    className: readAttr(attrs, "class"),
    alt: readAttr(attrs, "alt") ?? "",
    width: readAttr(attrs, "width"),
    height: readAttr(attrs, "height"),
    decoding: readAttr(attrs, "decoding") ?? "async",
    extra: leftoverAttrs(attrs).replace(/\/$/, "").trim(),
  });
}

export function expandLogoMarks(html) {
  return html.replace(MARK_RE, replaceMark).replace(PNG_RE, replaceMark);
}

export function firststepLogoPlugin() {
  return {
    name: "firststep-logo",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return expandLogoMarks(html);
      },
    },
  };
}
