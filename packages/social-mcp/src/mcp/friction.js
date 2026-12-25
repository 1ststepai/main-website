/** Counts which app hits which error on which tool, so next_action can be improved where assistants get stuck. */
const CLIENTS = ["claude", "cursor", "grok", "chatgpt", "openai", "codex"];

export const FRICTION_SCOPE = "mcp_error";

/** The app name is whatever the client sends, so only known names become part of a stored key. */
function clientFamily(name) {
  const text = String(name || "").toLowerCase();
  return CLIENTS.find((known) => text.includes(known)) || "other";
}

export function countToolError(store, { client, tool, code, now }) {
  const safeCode = /^[a-z][a-z0-9_]{0,47}$/.test(String(code || "")) ? code : "error";
  const month = new Date(now()).toISOString().slice(0, 7);
  try {
    store.incrementCounter(FRICTION_SCOPE, `${clientFamily(client)}:${tool}:${safeCode}`, month);
  } catch (error) {
    console.error("[postpath] tool error was not counted", error?.message);
  }
}
