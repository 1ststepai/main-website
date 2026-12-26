/** Per-workspace flags stored in that workspace's SQLite file. Missing keys stay at their safe defaults. */

export const SHARE_PUBLIC_VIRAL_STATS = "share_public_viral_stats";
export const CADENCE_WEBHOOK_URL = "cadence_webhook_url";
export const CADENCE_ESCALATION_MINUTES = "cadence_escalation_minutes";

export function createWorkspaceSettingsTables(sqlite) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS workspace_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);
}

export function createWorkspaceSettings({ sqlite }) {
  createWorkspaceSettingsTables(sqlite);
  const read = sqlite.prepare("SELECT value FROM workspace_settings WHERE key = ?");
  const write = sqlite.prepare(
    "INSERT INTO workspace_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );

  function get(key) {
    return read.get(String(key || ""))?.value ?? null;
  }

  function set(key, value) {
    write.run(String(key || ""), String(value));
  }

  return {
    get,
    set,
    sharePublicViralStats() {
      return get(SHARE_PUBLIC_VIRAL_STATS) === "1";
    },
    setSharePublicViralStats(on) {
      const enabled = Boolean(on);
      set(SHARE_PUBLIC_VIRAL_STATS, enabled ? "1" : "0");
      return enabled;
    },
    cadenceWebhookUrl() {
      return String(get(CADENCE_WEBHOOK_URL) || "").trim();
    },
    setCadenceWebhookUrl(url) {
      const next = String(url || "").trim();
      set(CADENCE_WEBHOOK_URL, next);
      return next;
    },
    cadenceEscalationMinutes() {
      const value = Number(get(CADENCE_ESCALATION_MINUTES));
      return Number.isFinite(value) && value >= 1 ? Math.min(24 * 60, Math.round(value)) : 60;
    },
    setCadenceEscalationMinutes(minutes) {
      const next = Math.min(24 * 60, Math.max(1, Math.round(Number(minutes) || 60)));
      set(CADENCE_ESCALATION_MINUTES, String(next));
      return next;
    },
  };
}
