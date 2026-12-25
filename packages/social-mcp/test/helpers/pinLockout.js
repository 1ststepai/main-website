import assert from "node:assert/strict";

export async function assertSpoofedHeaderCannotBypassPinLockout({
  deskPort,
  headerName,
  spoofedValue,
  lockedValue,
}) {
  const sessionUrl = `http://127.0.0.1:${deskPort}/workspace/session`;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await fetch(sessionUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        [headerName]: spoofedValue(attempt),
      },
      body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
    });
    assert.equal(failed.status, 401);
  }
  const locked = await fetch(sessionUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      [headerName]: lockedValue,
    },
    body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
  });
  assert.equal(locked.status, 429);
}
