// Shared by the owner-only schedule API and the desk. No credentials or media paths.
export function accountIdentity(connection) {
  if (!connection) return "unmapped";
  const fields = connection.platform === "instagram" ? ["instagram_id"]
    : connection.platform === "facebook" ? ["page_id"]
    : ["channel_id", "account_id", "user_id", "threads_user_id", "did", "handle"];
  return String(fields.map((key) => connection[key]).find(Boolean) || connection.account_label || "connected");
}

export function scheduleSnapshot({ profiles = [], connections = [], posts = [] }, approved = () => false) {
  const brands = new Map(profiles.map((profile) => [profile.id, profile]));
  return posts.filter((post) => post.status === "scheduled" && brands.has(post.profile_id)
    && Number.isFinite(Date.parse(post.scheduled_at))).map((post) => {
    // Publishing resolves this same brand + platform connection. Never borrow another brand's account.
    const connection = connections.find((row) => row.profile_id === post.profile_id && row.platform === post.platform);
    const accountId = accountIdentity(connection);
    return {
      id: post.id, profile_id: post.profile_id, brand: brands.get(post.profile_id).name,
      platform: post.platform, account_id: accountId,
      account_key: JSON.stringify([post.profile_id, post.platform, accountId]),
      account_label: connection?.account_label || "No account connected",
      connected: Boolean(connection), status: "scheduled", scheduled_at: post.scheduled_at,
      title: post.title || "", caption: post.caption || post.description || "",
      privacy_status: post.privacy_status,
      readiness: !connection ? "Account connection required"
        : brands.get(post.profile_id).trust_mode === "full_auto_post" ? "Auto-post enabled"
        : approved(post) ? "Approved" : "Owner approval required",
    };
  }).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || a.id.localeCompare(b.id));
}

export function selectSchedule(items, { brand = "", platform = "", account = "", start, end, now = Date.now(), upcoming = true } = {}) {
  return items.filter((item) => item.status === "scheduled"
    && (!brand || item.profile_id === brand) && (!platform || item.platform === platform)
    && (!account || item.account_key === account)
    && Number.isFinite(Date.parse(item.scheduled_at))
    && (start === undefined || Date.parse(item.scheduled_at) >= start)
    && (end === undefined || Date.parse(item.scheduled_at) < end)
    && (!upcoming || Date.parse(item.scheduled_at) >= now))
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || a.id.localeCompare(b.id));
}

// Calendar boundaries use local dates, so DST days may contain 23 or 25 hours.
export function weekDays(anchor) {
  const start = new Date(anchor);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return Array.from({ length: 8 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}
