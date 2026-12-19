import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { browserOpenAllowed } from "./publicUrl.js";

const BROWSER_OPENERS = {
  darwin: "/usr/bin/open",
  linux: "/usr/bin/xdg-open",
  win32: process.env.SystemRoot ? `${process.env.SystemRoot}\\System32\\cmd.exe` : "",
};

function allowedUrl(url) {
  return /^https:\/\//i.test(url) || /^http:\/\/127\.0\.0\.1(?::\d+)?\//i.test(url) || /^http:\/\/localhost(?::\d+)?\//i.test(url);
}

export async function tryOpenBrowser(url, env = process.env) {
  if (!allowedUrl(url) || !browserOpenAllowed(env)) {
    return { opened: false, reason: "browser_unavailable" };
  }
  const platform = process.platform;
  let command = "";
  let args = [];
  if (platform === "darwin" && existsSync(BROWSER_OPENERS.darwin)) {
    command = BROWSER_OPENERS.darwin;
    args = [url];
  } else if (platform === "linux" && existsSync(BROWSER_OPENERS.linux)) {
    command = BROWSER_OPENERS.linux;
    args = [url];
  } else if (platform === "win32" && BROWSER_OPENERS.win32 && existsSync(BROWSER_OPENERS.win32)) {
    command = BROWSER_OPENERS.win32;
    args = ["/c", "start", "", url];
  } else {
    return { opened: false, reason: "opener_missing" };
  }

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    try {
      const child = spawn(command, args, { detached: true, stdio: "ignore" });
      child.once("error", () => finish({ opened: false, reason: "opener_failed" }));
      child.once("exit", (code) => {
        if (code && code !== 0) finish({ opened: false, reason: "opener_failed" });
      });
      child.unref();
      setTimeout(() => finish({ opened: true }), 150);
    } catch {
      finish({ opened: false, reason: "opener_failed" });
    }
  });
}
