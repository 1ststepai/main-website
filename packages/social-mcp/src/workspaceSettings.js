/** Per-workspace flags stored in that workspace's SQLite file. Missing keys stay at their safe defaults. */

export const SHARE_PUBLIC_VIRAL_STATS = "share_public_viral_stats";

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
  };
}
