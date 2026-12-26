/**
 * Zero-touch 0–100 quality scores for PostPath drafts.
 * Scores use only the draft, attached media, and Brand Memory. Stored analytics never enter the math.
 */
import { decodeImage, imageSize } from "./imageDecode.js";
import { hasCustomThumbnail, isYouTubeShort, overlayWordCount, THUMBNAIL_MAX_BYTES } from "./videoCover.js";

export const QUALITY_PLATFORMS = ["youtube", "instagram", "facebook", "linkedin", "tiktok", "pinterest"];
export const QUALITY_GATE = 90;

export const DEFAULT_TIMEZONE = "America/New_York";

export const YOUTUBE_WEIGHTS = Object.freeze({
  title: 0.45,
  thumbnail: 0.45,
  description: 0.03,
  tags: 0.02,
  timing: 0.05,
});

export const PLATFORM_WEIGHTS = Object.freeze({
  youtube: YOUTUBE_WEIGHTS,
  instagram: { visual: 0.35, hook: 0.25, caption: 0.15, hashtags: 0.15, timing: 0.1 },
  facebook: { hook: 0.3, visual: 0.35, engagement: 0.15, hashtags: 0.1, timing: 0.1 },
  linkedin: { hook: 0.35, structure: 0.3, visual: 0.15, hashtags: 0.1, timing: 0.1 },
  tiktok: { visual: 0.3, hook: 0.3, hashtags: 0.2, compliance: 0.1, timing: 0.1 },
  pinterest: { visual: 0.4, title: 0.25, description: 0.15, destination: 0.1, timing: 0.1 },
});

export function postFormat(post = {}) {
  const platform = post.platform || "";
  const declared = String(post.type || post.format || "").toLowerCase();
  const video = String(post.media_content_type || "").startsWith("video/") || /\.(mp4|mov|webm)(?:$|[?#])/i.test(String(post.media_url || post.media_path || ""));
  const carousel = (Array.isArray(post.media) && post.media.length > 1) || declared === "carousel";
  if (declared === "story" || declared === "stories") return "story";
  if (platform === "instagram") return video || declared === "reel" || declared === "reels" ? "reel" : carousel ? "carousel" : "feed";
  if (platform === "facebook") return video || declared === "reel" ? "video" : "organic";
  if (platform === "youtube") return declared === "short" || isYouTubeShort(post) ? "short" : "video";
  if (platform === "tiktok") return "video";
  if (platform === "pinterest") return video ? "video" : "pin";
  if (platform === "linkedin") return video ? "video" : "organic";
  return declared || "organic";
}

const PEAK_WINDOWS = {
  "youtube:video": "Wed–Fri 2–4 PM or Mon–Thu 3–5 PM ET, plus weekend mornings 9–11 AM",
  "youtube:short": "Wed–Fri 2–4 PM or Mon–Thu 3–5 PM ET, plus weekend mornings 9–11 AM",
  "instagram:feed": "Tue–Thu 12–2 PM and 6–7 PM, Mon 2–4 PM, Thu 9 AM ET",
  "instagram:carousel": "Tue–Thu 12–2 PM and 6–7 PM, Mon 2–4 PM, Thu 9 AM ET",
  "instagram:reel": "Wed–Thu 6–11 PM and Tue–Wed 1–7 PM ET",
  "instagram:story": "Mon–Fri 8–10 AM, 12–2 PM, and 7–9 PM ET",
  "facebook:organic": "Tue–Wed 12–8 PM and Wed–Thu 8–10 AM ET",
  "facebook:video": "Tue–Thu 12–3 PM and 6–8 PM ET",
  "linkedin:organic": "Tue–Thu 10 AM–5 PM ET, core 10 AM–2 PM, plus Wed–Fri 3–5 PM",
  "linkedin:video": "Tue–Thu 10 AM–5 PM ET, core 10 AM–2 PM, plus Wed–Fri 3–5 PM",
  "tiktok:video": "Tue–Thu 2–6 PM, weekday evenings 6–9 PM, and Sun 9 AM–1 PM ET",
  "pinterest:pin": "Tue–Thu 10 AM–1 PM ET, plus Wed 8 AM–1 PM and Thu 2–4 PM",
  "pinterest:video": "Tue–Thu 10 AM–1 PM ET, plus Wed 8 AM–1 PM and Thu 2–4 PM",
};

function zonedParts(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday] ?? 0;
  return { weekday, hour: Number(parts.hour) % 24 };
}

function inHours(hour, start, end) {
  return hour >= start && hour < end;
}

function youtubeTimingBand(weekday, hour) {
  if (inHours(hour, 0, 6)) return "offpeak";
  const weekend = weekday === 0 || weekday === 6;
  if (weekend && inHours(hour, 9, 11)) return "peak";
  if (weekday >= 3 && weekday <= 5 && inHours(hour, 14, 16)) return "peak";
  if (weekday >= 1 && weekday <= 4 && inHours(hour, 15, 17)) return "peak";
  return "shoulder";
}

function instagramFeedBand(weekday, hour) {
  if (hour >= 1 && hour < 5) return "offpeak";
  if (weekday === 5 || weekday === 6 || weekday === 0) return hour >= 1 && hour < 5 ? "offpeak" : "shoulder";
  if (weekday >= 2 && weekday <= 4 && (inHours(hour, 12, 14) || inHours(hour, 18, 19))) return "peak";
  if (weekday === 1 && inHours(hour, 14, 16)) return "peak";
  if (weekday === 4 && hour === 9) return "peak";
  return "shoulder";
}

function instagramReelBand(weekday, hour) {
  if (hour >= 1 && hour < 5) return "offpeak";
  if ((weekday === 3 || weekday === 4) && inHours(hour, 18, 23)) return "peak";
  if ((weekday === 2 || weekday === 3) && inHours(hour, 13, 19)) return "peak";
  return "shoulder";
}

function instagramStoryBand(weekday, hour) {
  if (hour >= 1 && hour < 5) return "offpeak";
  if (weekday >= 1 && weekday <= 5 && (inHours(hour, 8, 10) || inHours(hour, 12, 14) || inHours(hour, 19, 21))) return "peak";
  return "shoulder";
}

function facebookOrganicBand(weekday, hour) {
  if (weekday === 0 || weekday === 6) return "offpeak";
  if ((weekday === 2 || weekday === 3) && inHours(hour, 12, 20)) return "peak";
  if ((weekday === 3 || weekday === 4) && inHours(hour, 8, 10)) return "peak";
  return "shoulder";
}

function facebookVideoBand(weekday, hour) {
  if (weekday === 0 || weekday === 6) return "offpeak";
  if (weekday >= 2 && weekday <= 4 && (inHours(hour, 12, 15) || inHours(hour, 18, 20))) return "peak";
  return "shoulder";
}

function linkedinTimingBand(weekday, hour) {
  if (weekday === 0 || weekday === 6) return "offpeak";
  if (weekday >= 2 && weekday <= 4 && inHours(hour, 10, 17)) return "peak";
  if (weekday >= 3 && weekday <= 5 && inHours(hour, 15, 17)) return "peak";
  return "shoulder";
}

function tiktokTimingBand(weekday, hour) {
  if (hour >= 1 && hour < 6) return "offpeak";
  if (weekday >= 2 && weekday <= 4 && inHours(hour, 14, 18)) return "peak";
  if (weekday >= 1 && weekday <= 5 && inHours(hour, 18, 21)) return "peak";
  if (weekday === 0 && inHours(hour, 9, 13)) return "peak";
  return "shoulder";
}

function pinterestTimingBand(weekday, hour) {
  if (weekday === 0 || weekday === 6) return "offpeak";
  if (weekday >= 2 && weekday <= 4 && inHours(hour, 10, 13)) return "peak";
  if (weekday === 3 && inHours(hour, 8, 13)) return "peak";
  if (weekday === 4 && inHours(hour, 14, 16)) return "peak";
  return "shoulder";
}

function timingBand(platform, format, weekday, hour) {
  if (platform === "youtube") return youtubeTimingBand(weekday, hour);
  if (platform === "instagram" && format === "reel") return instagramReelBand(weekday, hour);
  if (platform === "instagram" && format === "story") return instagramStoryBand(weekday, hour);
  if (platform === "instagram") return instagramFeedBand(weekday, hour);
  if (platform === "facebook" && format === "video") return facebookVideoBand(weekday, hour);
  if (platform === "facebook") return facebookOrganicBand(weekday, hour);
  if (platform === "linkedin") return linkedinTimingBand(weekday, hour);
  if (platform === "tiktok") return tiktokTimingBand(weekday, hour);
  if (platform === "pinterest") return pinterestTimingBand(weekday, hour);
  return "shoulder";
}

function recommendedWindow(platform, format) {
  return PEAK_WINDOWS[`${platform}:${format}`] || PEAK_WINDOWS[`${platform}:organic`] || PEAK_WINDOWS["youtube:video"];
}

/** Next peak hour in the brand timezone, as an ISO timestamp. */
export function nextBestSlotIso({ platform = "youtube", format = "video", now = Date.now(), timeZone = DEFAULT_TIMEZONE } = {}) {
  const zone = timeZone || DEFAULT_TIMEZONE;
  const start = new Date(now);
  start.setUTCMinutes(0, 0, 0);
  for (let step = 1; step <= 24 * 8; step += 1) {
    const candidate = new Date(start.getTime() + step * 60 * 60 * 1000);
    const { weekday, hour } = zonedParts(candidate, zone);
    if (timingBand(platform, format, weekday, hour) === "peak") return candidate.toISOString();
  }
  return new Date(now + 60 * 60 * 1000).toISOString();
}

export function scoreTiming({
  platform = "youtube",
  format = "video",
  scheduledAt = null,
  publishNow = false,
  now = Date.now(),
  timeZone = DEFAULT_TIMEZONE,
} = {}) {
  const zone = timeZone || DEFAULT_TIMEZONE;
  const recommended = recommendedWindow(platform, format);
  const next = nextBestSlotIso({ platform, format, now, timeZone: zone });
  if (!scheduledAt && !publishNow) {
    return {
      total: 100,
      band: "unscheduled",
      recommended_window: recommended,
      recommended_next_slot: next,
      next_best_slot_iso: next,
      format,
      note: "unscheduled",
    };
  }
  const at = scheduledAt ? new Date(scheduledAt) : new Date(now);
  if (Number.isNaN(at.getTime())) {
    return {
      total: 100,
      band: "unscheduled",
      recommended_window: recommended,
      recommended_next_slot: next,
      next_best_slot_iso: next,
      format,
      note: "unscheduled",
    };
  }
  const { weekday, hour } = zonedParts(at, zone);
  const band = timingBand(platform, format, weekday, hour);
  const total = band === "peak" ? 100 : band === "shoulder" ? 70 : 20;
  return {
    total,
    band,
    recommended_window: recommended,
    recommended_next_slot: next,
    next_best_slot_iso: next,
    format,
    weekday,
    hour,
    time_zone: zone,
    note: band === "peak" ? "Inside a peak window." : `This time is ${band}. Try ${recommended}.`,
  };
}

const STOP = new Set("a an the and or but if then so to of in on for with at by from as is are was were this that it you we they how why what your our".split(" "));

function clamp(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function fold(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(text) {
  return fold(text)
    .split(" ")
    .filter((word) => word.length >= 3 && !STOP.has(word));
}

function hashtags(text) {
  return [...String(text || "").matchAll(/#([\p{L}\p{N}_]{2,40})/gu)].map((match) => match[1].toLowerCase());
}

function primaryKeyword(title, extra = "") {
  const list = words(`${title} ${extra}`);
  return [...list].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))[0] || fold(title).split(" ")[0] || "";
}

function includesKeyword(text, keyword) {
  return Boolean(keyword) && fold(text).includes(keyword);
}

export function scoreBracket(total) {
  if (total >= 90) return "green";
  if (total >= 41) return "amber";
  return "red";
}

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function analyzeImage(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const size = imageSize(buf);
  const decoded = decodeImage(buf);
  const width = decoded.width || size.width || 0;
  const height = decoded.height || size.height || 0;
  const aspect = height ? width / height : 0;
  const analysis = {
    width,
    height,
    bytes: buf.length,
    aspect,
    contrast: 0,
    vibrancy: 0,
    sharpness: 0,
    blank: true,
    muddy: true,
    decoded: Boolean(decoded.data),
  };
  if (!decoded.data || !width || !height) {
    analysis.blank = buf.length < 800;
    analysis.muddy = buf.length < Math.max(1200, width * height * 0.02);
    return analysis;
  }
  const data = decoded.data;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 80));
  let sum = 0;
  let sumSq = 0;
  let sat = 0;
  let n = 0;
  let edge = 0;
  let edgeN = 0;
  let minL = 255;
  let maxL = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const o = (y * width + x) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const L = luminance(r, g, b);
      sum += L;
      sumSq += L * L;
      minL = Math.min(minL, L);
      maxL = Math.max(maxL, L);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      sat += max === 0 ? 0 : (max - min) / max;
      n += 1;
      if (x + step < width) {
        const o2 = (y * width + x + step) * 4;
        edge += Math.abs(L - luminance(data[o2], data[o2 + 1], data[o2 + 2]));
        edgeN += 1;
      }
    }
  }
  const mean = n ? sum / n : 0;
  const variance = n ? Math.max(0, sumSq / n - mean * mean) : 0;
  analysis.contrast = Math.sqrt(variance);
  analysis.vibrancy = n ? sat / n : 0;
  analysis.sharpness = edgeN ? edge / edgeN : 0;
  analysis.blank = maxL - minL < 12 || analysis.contrast < 8;
  analysis.muddy = analysis.contrast < 18 || analysis.vibrancy < 0.08;
  analysis.lumaRange = maxL - minL;
  return analysis;
}

function nearAspect(aspect, target, slack = 0.08) {
  return aspect > 0 && Math.abs(aspect - target) / target <= slack;
}

export function scoreThumbnail({
  bytes = null,
  overlay = "",
  title = "",
  coverTimestampMs = null,
  shortForm = false,
  platform = "youtube",
} = {}) {
  const improvements = [];
  const checklist = {
    high_res_16x9: false,
    overlay_brief: overlayWordCount(overlay) <= 5,
    overlay_not_duplicate: true,
  };
  if (!bytes || !bytes.length) {
    if (coverTimestampMs != null) {
      return {
        total: shortForm ? 72 : 58,
        resolution: 40,
        contrast: 40,
        clarity: 40,
        overlay: overlayWordCount(overlay) <= 5 ? 80 : 40,
        improvements: ["Attach a custom 1280×720 thumbnail for a stronger cover score."],
        checklist,
      };
    }
    return {
      total: shortForm ? 70 : 28,
      resolution: 0,
      contrast: 0,
      clarity: 0,
      overlay: 50,
      improvements: [shortForm ? "Shorts use YouTube's own frame picker." : "Add a custom 1280×720 thumbnail under 2 MB."],
      checklist,
    };
  }
  const image = analyzeImage(bytes);
  let resolution = 0;
  if (image.width >= 1280 && image.height >= 720) resolution += 50;
  else if (image.width >= 640 && image.height >= 360) resolution += 28;
  else resolution += 8;
  if (nearAspect(image.aspect, 16 / 9, 0.12) || (platform !== "youtube" && image.aspect > 0)) resolution += 30;
  if (image.bytes > 0 && image.bytes <= THUMBNAIL_MAX_BYTES) resolution += 20;
  else improvements.push("Keep the thumbnail under 2 MB.");
  if (image.width < 1280 || image.height < 720) improvements.push("Export the thumbnail at 1280×720 or larger.");
  checklist.high_res_16x9 = image.width >= 1280 && image.height >= 720 && nearAspect(image.aspect, 16 / 9, 0.12);

  let contrast = 20;
  if (image.decoded) {
    contrast = clamp((image.contrast / 55) * 70 + ((image.lumaRange || 0) / 180) * 30);
    if (image.blank) {
      contrast = Math.min(contrast, 25);
      improvements.push("The thumbnail looks blank or too flat. Add a clear subject and stronger contrast.");
    } else if (image.muddy) {
      contrast = Math.min(contrast, 55);
      improvements.push("Raise color and luminance contrast so the subject stands out.");
    }
  } else if (image.bytes > 20_000) contrast = 62;

  let clarity = 25;
  if (image.decoded) {
    clarity = clamp((image.sharpness / 18) * 70 + (image.muddy ? 10 : 30));
    if (image.sharpness < 6) improvements.push("The thumbnail looks soft or blurry. Use a sharper frame.");
  } else if (image.bytes > 40_000) clarity = 60;

  const overlayWords = overlayWordCount(overlay);
  let overlayScore = 100;
  if (overlayWords > 6) {
    overlayScore = 35;
    improvements.push("Keep thumbnail overlay text to 0–5 punchy words.");
  } else if (overlayWords === 6) overlayScore = 70;
  const overlayFold = fold(overlay);
  const titleFold = fold(title);
  if (overlayFold && titleFold && (overlayFold === titleFold || titleFold.includes(overlayFold) && overlayWords >= 4)) {
    overlayScore = Math.min(overlayScore, 45);
    checklist.overlay_not_duplicate = false;
    improvements.push("Make overlay text complement the title instead of repeating it.");
  }

  const total = clamp(resolution * 0.34 + contrast * 0.28 + clarity * 0.22 + overlayScore * 0.16);
  return {
    total,
    resolution: clamp(resolution),
    contrast: clamp(contrast),
    clarity: clamp(clarity),
    overlay: clamp(overlayScore),
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    improvements: improvements.slice(0, 3),
    checklist,
  };
}

function scoreYouTubeTitle(title) {
  const text = String(title || "").trim();
  const len = text.length;
  const improvements = [];
  let brevity = 20;
  if (len >= 20 && len <= 60) brevity = 100;
  else if (len >= 45 && len <= 65) brevity = 92;
  else if (len > 70) {
    brevity = 35;
    improvements.push("Shorten the title to 20–60 characters so it stays visible on mobile.");
  } else if (len < 20) {
    brevity = 40;
    improvements.push("Give the title 20–60 characters with a clear promise.");
  } else brevity = 75;

  const keyword = primaryKeyword(text);
  const front = fold(text).slice(0, 28);
  let keywordScore = includesKeyword(front, keyword) ? 100 : includesKeyword(text, keyword) ? 62 : 30;
  if (keywordScore < 80) improvements.push("Put the primary keyword near the front of the title.");

  let hook = 35;
  if (/\d/.test(text)) hook += 25;
  if (/\b(how to|why|without|vs|versus|before|after)\b/i.test(text)) hook += 25;
  if (/\b(you|your)\b/i.test(text)) hook += 10;
  hook = clamp(hook);
  if (hook < 70) improvements.push("Add a number, outcome, or how-to hook so the title earns the click.");

  const letters = text.replace(/[^A-Za-z]/g, "");
  const caps = letters && letters === letters.toUpperCase() && letters.length > 8;
  const casing = caps ? 20 : /[!?]{2,}/.test(text) ? 55 : 100;
  if (caps) improvements.push("Use normal title case instead of ALL CAPS.");

  const total = clamp(brevity * 0.3 + keywordScore * 0.28 + hook * 0.27 + casing * 0.15);
  return { total, brevity, keyword: keywordScore, hook, casing, improvements };
}

function scoreYouTubeDescription(description, keyword) {
  const text = String(description || "");
  const improvements = [];
  const fold150 = fold(text.slice(0, 150));
  let hook = fold150.length >= 40 ? 70 : 35;
  if (includesKeyword(text.slice(0, 150), keyword)) hook = 100;
  else improvements.push("Put the primary keyword in the first 150 characters of the description.");
  let length = text.length >= 250 ? 100 : text.length >= 120 ? 60 : 25;
  if (text.length < 250) improvements.push("Write at least 250 characters in the description.");
  const chapters = /(?:^|\n)\s*\d{1,2}:\d{2}/.test(text);
  const cta = /https?:\/\//i.test(text) || /\b(subscribe|watch|download|comment|start here)\b/i.test(text);
  const structure = (chapters ? 50 : 0) + (cta ? 50 : 20);
  if (!chapters) improvements.push("Add chapter timestamps such as 0:00.");
  if (!cta) improvements.push("Add a clear call to action or link.");
  return {
    total: clamp(hook * 0.4 + length * 0.3 + structure * 0.3),
    hook,
    length,
    chapters,
    cta,
    improvements,
  };
}

function scoreYouTubeTags(tags, title, description, memory, keyword) {
  const list = [...new Set((tags || []).map((tag) => fold(tag)).filter(Boolean))];
  const improvements = [];
  let count = list.length >= 5 && list.length <= 12 ? 100 : list.length >= 3 ? 60 : 20;
  if (list.length < 5) improvements.push("Add at least 5 relevant tags.");
  const inTitle = includesKeyword(title, keyword);
  const inDescription = includesKeyword(description, keyword);
  const inTags = list.some((tag) => tag.includes(keyword) || keyword.includes(tag));
  const tripled = inTitle && inDescription && inTags;
  if (!tripled) improvements.push("Use the primary keyword in the title, description, and tags.");
  const brandBits = words(`${memory?.voice || ""} ${(memory?.rules || []).map((rule) => rule.text || rule.value || "").join(" ")}`);
  const aligned = list.filter((tag) => fold(`${title} ${description}`).includes(tag) || brandBits.includes(tag)).length;
  const relevance = list.length ? clamp((aligned / list.length) * 100) : 0;
  return {
    total: clamp(count * 0.45 + (tripled ? 100 : 35) * 0.4 + relevance * 0.15),
    count: list.length,
    tripled,
    in_title: inTitle,
    in_description: inDescription,
    improvements,
  };
}

function scoreYouTubeSchedule(post) {
  let total = 20;
  if (post.youtube_category_id) total += 40;
  if (post.youtube_playlist_id) total += 20;
  if (post.scheduled_at) total += 20;
  const improvements = [];
  if (!post.youtube_category_id) improvements.push("Choose a YouTube category.");
  return { total: clamp(total), improvements };
}

function scoreYouTube(post, ctx) {
  const title = scoreYouTubeTitle(post.title);
  const keyword = primaryKeyword(post.title);
  const description = scoreYouTubeDescription(post.description || post.caption, keyword);
  const tags = scoreYouTubeTags(post.tags, post.title, post.description || post.caption, ctx.memory, keyword);
  const timing = ctx.timing;
  const thumbnail = ctx.thumbnailScore;
  const total = clamp(
    title.total * YOUTUBE_WEIGHTS.title +
      thumbnail.total * YOUTUBE_WEIGHTS.thumbnail +
      description.total * YOUTUBE_WEIGHTS.description +
      tags.total * YOUTUBE_WEIGHTS.tags +
      timing.total * YOUTUBE_WEIGHTS.timing,
  );
  const checklist = {
    five_plus_tags: (post.tags || []).length >= 5,
    keywords_in_title: tags.in_title,
    keywords_in_description: tags.in_description,
    tripled_keywords: tags.tripled,
    chapters: description.chapters,
    high_res_16x9_thumbnail: Boolean(thumbnail.checklist?.high_res_16x9),
  };
  const improvements = [...title.improvements, ...thumbnail.improvements, ...description.improvements, ...tags.improvements];
  if (timing.band === "offpeak" || timing.band === "shoulder") improvements.push(`Move this post to ${timing.recommended_window}.`);
  improvements.splice(4);
  const shortForm = isYouTubeShort(post);
  const thumbGate = shortForm || !hasCustomThumbnail(post) ? true : thumbnail.total >= QUALITY_GATE;
  const passed = total >= QUALITY_GATE && title.total >= QUALITY_GATE && thumbGate;
  return {
    platform: "youtube",
    total,
    title_score: title.total,
    thumbnail_score: thumbnail.total,
    description_score: description.total,
    tags_score: tags.total,
    timing_score: timing.total,
    weights: YOUTUBE_WEIGHTS,
    subscores: {
      title: title.total,
      thumbnail: thumbnail.total,
      description: description.total,
      tags: tags.total,
      timing,
    },
    checklist,
    passed_90_gate: passed,
    improvements,
    bracket: scoreBracket(total),
  };
}

export function isVideoPost(post = {}) {
  if ((post.platform || "") === "youtube") return true;
  const hasMedia = Boolean(post.media?.length || post.media_path || post.media_url);
  if (!hasMedia) return false;
  if (String(post.media_content_type || "").startsWith("video/")) return true;
  return /\.(mp4|mov|webm)(?:$|[?#])/i.test(String(post.media_url || post.media_path || ""));
}

function visualScore(ctx, { needCover = false, ideal = [] } = {}) {
  const image = ctx.visual;
  const improvements = [];
  if (!image && !ctx.hasMedia) {
    return { total: 25, improvements: ["Attach a photo or video."] };
  }
  if (!image) {
    let total = 62;
    if (needCover && ctx.post.cover_timestamp_ms == null && !hasCustomThumbnail(ctx.post)) {
      total = 48;
      improvements.push("Set a cover image or frame timestamp.");
    }
    return { total, improvements };
  }
  let total = 40;
  if (image.width >= 1080 || image.height >= 1080) total += 20;
  if (ideal.some((ratio) => nearAspect(image.aspect, ratio, 0.12))) total += 20;
  else improvements.push("Use a recommended aspect ratio for this network.");
  if (!image.blank && !image.muddy) total += 20;
  else improvements.push("Use a sharper, higher-contrast visual.");
  if (needCover && (hasCustomThumbnail(ctx.post) || ctx.post.cover_timestamp_ms != null)) total += 8;
  return { total: clamp(total), improvements };
}

function hookScore(text, limit, { min = 40 } = {}) {
  const slice = String(text || "").slice(0, limit);
  let total = slice.length >= min ? 70 : 35;
  if (/\d/.test(slice) || /[?]/.test(slice) || /\b(how|why|stop|start)\b/i.test(slice)) total += 20;
  if (slice.length >= min) total += 10;
  return { total: clamp(total), improvements: total < 80 ? [`Strengthen the first ${limit} characters before the fold.`] : [] };
}

function scoreInstagram(post, ctx) {
  const caption = post.caption || "";
  const visual = visualScore(ctx, { needCover: String(post.media_content_type || "").startsWith("video/"), ideal: [4 / 5, 1, 9 / 16] });
  const hook = hookScore(caption, 125, { min: 40 });
  const tags = hashtags(caption);
  let hash = tags.length >= 3 && tags.length <= 5 ? 100 : tags.length > 10 ? 25 : tags.length ? 60 : 30;
  const cta = /\n/.test(caption) || /[?]/.test(caption) || /\b(comment|save|share|link)\b/i.test(caption) ? 90 : 50;
  const timing = ctx.timing;
  const total = clamp(visual.total * 0.35 + hook.total * 0.25 + cta * 0.15 + hash * 0.15 + timing.total * 0.1);
  const improvements = [...visual.improvements, ...hook.improvements];
  if (tags.length < 3 || tags.length > 5) improvements.push("Use 3–5 relevant Instagram hashtags.");
  if (tags.length > 10) improvements.push("Remove spammy extra hashtags.");
  if (timing.total < 100 && timing.band !== "unscheduled") improvements.push(`Move this post to ${timing.recommended_window}.`);
  return pack("instagram", total, { visual: visual.total, hook: hook.total, caption: cta, hashtags: hash, timing }, improvements);
}

function scoreFacebook(post, ctx) {
  const caption = post.caption || "";
  const first = caption.split(/\n/)[0] || caption;
  let hook = first.length >= 40 && first.length <= 180 ? 90 : first.length ? 55 : 20;
  if (caption.length > 500) hook -= 15;
  const visual = ctx.hasMedia || post.link_url ? 88 : 78;
  const bait = /\b(like if|share if|comment yes|tag a friend)\b/i.test(caption);
  const engage = bait ? 30 : /\b(comment|tell|what|how)\b/i.test(caption) ? 88 : 60;
  const tags = hashtags(caption);
  const hash = tags.length <= 3 ? 100 : 40;
  const timing = ctx.timing;
  const total = clamp(hook * 0.3 + visual * 0.35 + engage * 0.15 + hash * 0.1 + timing.total * 0.1);
  const improvements = [];
  if (hook < 80) improvements.push("Open with 1–2 punchy lines between 40 and 180 characters.");
  if (!ctx.hasMedia && !post.link_url) improvements.push("A photo, video, or clean link can lift reach, and a text-only post is still valid.");
  if (bait) improvements.push("Drop engagement-bait phrasing.");
  if (tags.length > 3) improvements.push("Keep Facebook to 0–3 hashtags.");
  if (timing.total < 100 && timing.band !== "unscheduled") improvements.push(`Move this post to ${timing.recommended_window}.`);
  return pack("facebook", total, { hook: clamp(hook), visual, engagement: engage, hashtags: hash, timing }, improvements);
}

function scoreLinkedIn(post, ctx) {
  const caption = post.caption || "";
  const hook = hookScore(caption, 210, { min: 140 });
  let structure = caption.length >= 300 && caption.length <= 1500 ? 80 : caption.length >= 120 ? 55 : 25;
  if (/\n/.test(caption) || /^[-*•]/m.test(caption)) structure += 15;
  if (/[?]/.test(caption)) structure += 5;
  const visual = ctx.hasMedia || post.link_url ? 86 : 80;
  const tags = hashtags(caption);
  const hash = tags.length >= 3 && tags.length <= 5 ? 100 : tags.length ? 55 : 25;
  const timing = ctx.timing;
  const total = clamp(hook.total * 0.35 + clamp(structure) * 0.3 + visual * 0.15 + hash * 0.1 + timing.total * 0.1);
  const improvements = [...hook.improvements];
  if (caption.length < 300) improvements.push("Aim for 300–1,500 characters with short paragraphs.");
  if (tags.length < 3 || tags.length > 5) improvements.push("Use 3–5 focused LinkedIn hashtags.");
  if (timing.total < 100 && timing.band !== "unscheduled") improvements.push(`Move this post to ${timing.recommended_window}.`);
  return pack("linkedin", total, { hook: hook.total, structure: clamp(structure), visual, hashtags: hash, timing }, improvements);
}

function scoreTikTok(post, ctx) {
  const visual = visualScore(ctx, { needCover: true, ideal: [9 / 16] });
  const hook = hookScore(post.caption || "", 100, { min: 30 });
  const tags = hashtags(post.caption || "");
  const hash = tags.length >= 3 && tags.length <= 6 ? 100 : tags.length ? 55 : 20;
  const disclose = post.made_with_ai ? 100 : 80;
  const timing = ctx.timing;
  const total = clamp(visual.total * 0.3 + hook.total * 0.3 + hash * 0.2 + disclose * 0.1 + timing.total * 0.1);
  const improvements = [...visual.improvements, ...hook.improvements];
  if (post.cover_timestamp_ms == null) improvements.push("Pick a TikTok cover frame timestamp.");
  if (tags.length < 3 || tags.length > 6) improvements.push("Use 3–6 relevant TikTok hashtags.");
  if (timing.total < 100 && timing.band !== "unscheduled") improvements.push(`Move this post to ${timing.recommended_window}.`);
  return pack("tiktok", total, { visual: visual.total, hook: hook.total, hashtags: hash, compliance: disclose, timing }, improvements);
}

function scorePinterest(post, ctx) {
  const visual = visualScore(ctx, { needCover: String(post.media_content_type || "").startsWith("video/"), ideal: [2 / 3] });
  const title = String(post.title || "");
  let titleScore = title.length >= 40 && title.length <= 100 ? 90 : title.length ? 55 : 20;
  if (words(title).length >= 3) titleScore += 8;
  const description = String(post.description || post.caption || "");
  let desc = description.length >= 100 && description.length <= 500 ? 90 : description.length ? 50 : 20;
  const dest = (post.link_url ? 50 : 0) + (post.board_id ? 50 : 0);
  const timing = ctx.timing;
  const total = clamp(visual.total * 0.4 + clamp(titleScore) * 0.25 + desc * 0.15 + dest * 0.1 + timing.total * 0.1);
  const improvements = [...visual.improvements];
  if (title.length < 40) improvements.push("Write a 40–100 character keyword-rich Pin title.");
  if (description.length < 100) improvements.push("Write a 100–500 character keyword description.");
  if (!post.link_url) improvements.push("Add the destination link.");
  if (!post.board_id) improvements.push("Choose a Pinterest board.");
  if (timing.total < 100 && timing.band !== "unscheduled") improvements.push(`Move this post to ${timing.recommended_window}.`);
  return pack("pinterest", total, { visual: visual.total, title: clamp(titleScore), description: desc, destination: dest, timing }, improvements);
}

function pack(platform, total, subscores, improvements) {
  const rounded = clamp(total);
  return {
    platform,
    total: rounded,
    subscores,
    passed_90_gate: rounded >= QUALITY_GATE,
    improvements: improvements.filter(Boolean).slice(0, 4),
    bracket: scoreBracket(rounded),
  };
}

export function scoreDraft(post, { brand = {}, memory = {}, thumbnailBytes = null, mediaBytes = null, now = Date.now(), publishNow = false } = {}) {
  const platform = post?.platform || "facebook";
  const visualBytes = thumbnailBytes || (String(post?.media_content_type || "").startsWith("image/") ? mediaBytes : null);
  const thumbnailScore = scoreThumbnail({
    bytes: thumbnailBytes,
    overlay: post?.thumbnail_overlay_text || "",
    title: post?.title || "",
    coverTimestampMs: post?.cover_timestamp_ms,
    shortForm: platform === "youtube" && isYouTubeShort(post),
    platform,
  });
  const format = postFormat(post);
  const timing = scoreTiming({
    platform,
    format,
    scheduledAt: post?.scheduled_at || null,
    publishNow: Boolean(publishNow || post?.publish_now),
    now,
    timeZone: brand?.timezone || DEFAULT_TIMEZONE,
  });
  const ctx = {
    brand,
    memory,
    post,
    thumbnailScore,
    timing,
    visual: visualBytes ? analyzeImage(visualBytes) : null,
    hasMedia: Boolean(post?.media?.length || post?.media_path || post?.media_url),
  };
  if (platform === "youtube") {
    const youtube = scoreYouTube(post, ctx);
    return { ...youtube, thumbnail: thumbnailScore };
  }
  const scored =
    platform === "instagram"
      ? scoreInstagram(post, ctx)
      : platform === "facebook"
        ? scoreFacebook(post, ctx)
        : platform === "linkedin"
          ? scoreLinkedIn(post, ctx)
          : platform === "tiktok"
            ? scoreTikTok(post, ctx)
            : platform === "pinterest"
              ? scorePinterest(post, ctx)
              : pack(platform, 70, {}, []);
  if (!isVideoPost(post)) return scored;
  return { ...scored, thumbnail_score: thumbnailScore.total, thumbnail: thumbnailScore };
}

const POLISH_FLOOR = 85;

function captionOf(post) {
  return String(post.caption || post.description || "");
}

function writeCaption(post, text) {
  const next = { ...post, caption: text };
  if (post.platform === "youtube" || post.platform === "pinterest") next.description = text;
  return next;
}

function polishHashtags(post) {
  const platform = post.platform;
  const text = captionOf(post);
  const tags = hashtags(text);
  let want = null;
  if (platform === "instagram" || platform === "linkedin") {
    if (tags.length >= 3 && tags.length <= 5) return post;
    want = 4;
  } else if (platform === "facebook") {
    if (tags.length <= 3) return post;
    want = 3;
  } else if (platform === "tiktok") {
    if (tags.length >= 3 && tags.length <= 6) return post;
    want = 4;
  } else {
    return post;
  }
  const kept = tags.slice(0, want);
  const seed = words(`${post.title || ""} ${text}`).slice(0, 6);
  while (kept.length < Math.min(want, platform === "facebook" ? 3 : 3) && seed.length) {
    const next = seed.shift();
    if (next && !kept.includes(next)) kept.push(next);
  }
  const stripped = text.replace(/#[\p{L}\p{N}_]{2,40}/gu, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const line = kept.map((tag) => `#${tag}`).join(" ");
  return writeCaption(post, line ? `${stripped}\n\n${line}` : stripped);
}

function polishHook(post) {
  const platform = post.platform;
  const text = captionOf(post).trim();
  if (!text) return post;
  const first = text.split(/\n/)[0] || text;
  if (platform === "facebook" && first.length < 40) {
    let opener = first;
    while (opener.length < 40) opener = `${opener}${opener.endsWith("?") ? " Tell us what you think." : " — what should we do next?"}`;
    const rest = text.slice(first.length).trim();
    return writeCaption(post, rest ? `${opener}\n${rest}` : opener);
  }
  if ((platform === "linkedin" || platform === "instagram" || platform === "tiktok") && !/[?]/.test(text.slice(0, 180)) && !/\d/.test(text.slice(0, 180))) {
    const hooked = `${text}${text.endsWith("?") ? "" : " What would you add?"}`;
    return writeCaption(post, hooked);
  }
  return post;
}

function polishStructure(post) {
  const text = captionOf(post).trim();
  if (!text) return post;
  if (post.platform === "linkedin" && text.length < 300) {
    const extra = " The useful part is the next step: name the owner, the handoff, and the follow-up so the work does not stall.";
    if (!text.includes("next step")) return writeCaption(post, `${text}\n\n${extra.trim()}`);
  }
  if ((post.platform === "facebook" || post.platform === "instagram" || post.platform === "linkedin") && !/\n/.test(text) && !/[?]/.test(text)) {
    return writeCaption(post, `${text}\n\nWhat should we do next?`);
  }
  return post;
}

function polishTiming(post, { brand = {}, now = Date.now() } = {}) {
  if (!post.scheduled_at) return post;
  const timing = scoreTiming({
    platform: post.platform,
    format: postFormat(post),
    scheduledAt: post.scheduled_at,
    now,
    timeZone: brand.timezone || DEFAULT_TIMEZONE,
  });
  if (timing.band === "peak") return post;
  return {
    ...post,
    scheduled_at: nextBestSlotIso({
      platform: post.platform,
      format: postFormat(post),
      now: Math.max(now, Date.parse(post.scheduled_at) || now),
      timeZone: brand.timezone || DEFAULT_TIMEZONE,
    }),
  };
}

/**
 * Up to 3 deterministic passes that fix hook, hashtags, structure, and timing.
 * Media problems stay flagged when the draft is still under 85.
 */
export function autoPolishDraft(post, { brand = {}, memory = {}, thumbnailBytes = null, mediaBytes = null, now = Date.now(), publishNow = false } = {}) {
  let draft = { ...post, tags: Array.isArray(post.tags) ? [...post.tags] : post.tags };
  const ctx = { brand, memory, thumbnailBytes, mediaBytes, now, publishNow };
  let score = scoreDraft(draft, ctx);
  const passes = [];
  for (let pass = 0; pass < 3 && score.total < POLISH_FLOOR; pass += 1) {
    const before = score.total;
    draft = polishHook(draft);
    draft = polishHashtags(draft);
    draft = polishStructure(draft);
    draft = polishTiming(draft, { brand, now });
    score = scoreDraft(draft, ctx);
    passes.push({ pass: pass + 1, before, after: score.total });
    if (score.total <= before) break;
  }
  const remaining = score.total < POLISH_FLOOR ? [...(score.improvements || [])] : [];
  if (score.total < POLISH_FLOOR && !draft.media?.length && !draft.media_path && !draft.media_url && draft.platform !== "facebook" && draft.platform !== "linkedin") {
    remaining.unshift("Attach the photo or video this network needs.");
  }
  return {
    post: draft,
    score,
    polished: passes.some((row) => row.after > row.before),
    passes,
    remaining,
    floor: POLISH_FLOOR,
  };
}

export function qualityHoldReason(score) {
  const misses = (score?.improvements || []).slice(0, 2).join(" ");
  const timing = score?.subscores?.timing;
  const timingNote =
    timing && timing.band && timing.band !== "peak" && timing.band !== "unscheduled"
      ? ` Timing is ${timing.band}; try ${timing.recommended_window}.`
      : "";
  return `Quality score ${score?.total ?? 0}/100 is below 90. ${misses}${timingNote}`.trim();
}

export function passesAutoPostGate(score) {
  return Boolean(score?.passed_90_gate && score.total >= QUALITY_GATE);
}
