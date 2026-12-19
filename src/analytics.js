const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
const UTM_STORAGE_KEY = "postpath:utm:v1";
const MAX_VALUE_LENGTH = 180;
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

function cleanValue(value) {
  return String(value || "").trim().slice(0, MAX_VALUE_LENGTH);
}

function readEnv(name) {
  try {
    return cleanValue(import.meta.env?.[name]);
  } catch {
    return "";
  }
}

function readStoredUtms() {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(UTM_STORAGE_KEY) || "null");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function storeUtms(value) {
  try {
    window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Attribution still works for the current page when storage is unavailable.
  }
}

export function attributionFromUrl(url = window.location.href) {
  const parsed = new URL(url, window.location.origin);
  return UTM_KEYS.reduce((result, key) => {
    const value = cleanValue(parsed.searchParams.get(key));
    if (value) result[key] = value;
    return result;
  }, {});
}

export function captureUtms() {
  const current = attributionFromUrl();
  const stored = readStoredUtms();
  const merged = { ...stored, ...current };
  if (Object.keys(current).length) storeUtms(merged);
  return merged;
}

export function getAttribution() {
  const stored = captureUtms();
  return {
    referrer: cleanValue(document.referrer),
    utm_source: cleanValue(stored.utm_source),
    utm_medium: cleanValue(stored.utm_medium),
    utm_campaign: cleanValue(stored.utm_campaign),
    utm_content: cleanValue(stored.utm_content),
  };
}

function posthogHost() {
  return readEnv("VITE_POSTHOG_HOST") || DEFAULT_POSTHOG_HOST;
}

function assetsHost(apiHost) {
  try {
    const host = new URL(apiHost).hostname;
    if (host.startsWith("eu.")) return "https://eu-assets.i.posthog.com";
    return "https://us-assets.i.posthog.com";
  } catch {
    return "https://us-assets.i.posthog.com";
  }
}

function loadPostHog() {
  const key = readEnv("VITE_POSTHOG_KEY");
  if (!key || window.posthog?.__loaded) return Boolean(key);

  const apiHost = posthogHost();
  window.posthog = window.posthog || [];
  const queue = window.posthog;
  queue._i = queue._i || [];
  queue.init = function init(token, config, name) {
    let instance = queue;
    if (name) {
      queue[name] = [];
      instance = queue[name];
    }
    instance.people = instance.people || [];
    instance.toString = function toString(stub) {
      if (name) return `posthog.${name}`;
      return stub ? "posthog" : "posthog (stub)";
    };
    instance.people.toString = function peopleToString() {
      return `${instance.toString(1)}.people (stub)`;
    };
    "capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset startSessionRecording stopSessionRecording".split(" ").forEach((method) => {
      instance[method] = function queued() {
        instance.push([method].concat(Array.prototype.slice.call(arguments)));
      };
    });
    queue._i.push([token, config, name]);
  };
  queue.__SV = 1;

  const script = document.createElement("script");
  script.async = true;
  script.src = `${assetsHost(apiHost)}/static/array.js`;
  document.head.appendChild(script);

  queue.init(key, {
    api_host: apiHost,
    capture_pageview: true,
    capture_pageleave: true,
    persistence: "localStorage+cookie",
    autocapture: false,
    disable_session_recording: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "[data-private], input[type=email]",
    },
  });
  return true;
}

function loadCloudflareAnalytics() {
  const token = readEnv("VITE_CF_ANALYTICS_TOKEN");
  if (!token || document.querySelector("script[data-cf-beacon]")) return Boolean(token);
  const script = document.createElement("script");
  script.defer = true;
  script.src = "https://static.cloudflareinsights.com/beacon.min.js";
  script.dataset.cfBeacon = JSON.stringify({ token });
  document.head.appendChild(script);
  return true;
}

export function track(eventName, properties = {}) {
  const safe = Object.entries(properties).reduce((result, [key, value]) => {
    if (["email", "name"].includes(key)) return result;
    if (["string", "number", "boolean"].includes(typeof value)) {
      result[key] = typeof value === "string" ? cleanValue(value) : value;
    }
    return result;
  }, {});

  try {
    window.posthog?.capture?.(eventName, safe);
  } catch {
    // Analytics must never block the page.
  }
}

function handleTrackedClick(event) {
  const target = event.target.closest("[data-cta], [data-intent-group] button, a.btn, button.btn");
  if (!target) return;

  if (target.matches("[data-intent-group] button")) {
    track("intent_selected", {
      group: cleanValue(target.closest("[data-intent-group]")?.dataset.intentGroup),
      value: cleanValue(target.dataset.value || target.textContent),
    });
    return;
  }

  const cta = cleanValue(target.dataset.cta || target.textContent);
  if (!cta) return;
  track("cta_clicked", {
    cta,
    placement: cleanValue(target.dataset.placement || "page"),
  });
}

export function initAnalytics() {
  captureUtms();
  loadPostHog();
  loadCloudflareAnalytics();
  document.addEventListener("click", handleTrackedClick);
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.postpathAnalytics = {
    track,
    getAttribution,
    captureUtms,
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAnalytics, { once: true });
  } else {
    initAnalytics();
  }
}
