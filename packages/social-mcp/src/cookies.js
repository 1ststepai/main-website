function decoded(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** A cookie that cannot be read is treated as missing, so a broken one signs you out instead of failing the page. */
export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    const value = decoded(part.slice(idx + 1).trim());
    if (value !== null) out[part.slice(0, idx).trim()] = value;
  }
  return out;
}

export function readCookie(req, name) {
  return parseCookies(req?.headers?.cookie)[name] || "";
}
