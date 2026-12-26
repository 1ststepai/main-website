import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptSuggestion,
  dismissSuggestion,
  rankComposerSuggestions,
} from "../src/desk/composerSuggest.js";
import { validateWebUpload } from "../src/desk/webMediaUpload.js";

const brand = { id: "acme", name: "Acme Coffee", voice: "Neighborhood espresso bar" };
const memory = {
  voice: "Neighborhood espresso bar",
  rules: [{ text: "Do: mention weekend brunch" }],
  observed: [{ platform: "instagram", top_hashtags: ["coffee", "latte"] }],
  performance: { winners: [{ post_id: "win-1" }] },
};
const posts = [
  {
    id: "win-1",
    status: "published",
    caption: "Saturday espresso and oat milk latte #espresso #coffee",
    tags: ["espresso"],
  },
  {
    id: "old-1",
    status: "published",
    caption: "Meet us at the bar @acmecoffee",
  },
];
const connections = [{ platform: "instagram", account_label: "@acmecoffee" }];

test("keyword extraction and ranking put the closest draft matches first", () => {
  const ranked = rankComposerSuggestions({
    text: "Saturday espresso and oat milk latte",
    platform: "instagram",
    brand,
    memory,
    posts,
    connections,
  });
  assert.ok(ranked.extracted.includes("espresso"));
  assert.ok(ranked.extracted.includes("latte") || ranked.extracted.includes("oat milk"));
  assert.ok(ranked.hashtags.length >= 2);
  assert.ok(ranked.hashtags[0].score >= ranked.hashtags[1].score);
  assert.equal(ranked.hashtags[0].value, "#espresso");
  const saturday = ranked.hashtags.find((row) => row.value === "#saturday");
  if (saturday) assert.ok(ranked.hashtags[0].score >= saturday.score);
  assert.ok(["Top match", "Strong", "Relevant"].includes(ranked.hashtags[0].badge));
  assert.ok(ranked.keywords[0].score >= ranked.keywords.at(-1).score);
  assert.equal(ranked.mentions[0].value, "@acmecoffee");
});

test("1-tap accept writes the suggestion once, and dismiss hides it", () => {
  const first = acceptSuggestion({
    caption: "Saturday espresso",
    tags: [],
    platform: "instagram",
    suggestion: { kind: "hashtag", value: "#espresso" },
  });
  assert.match(first.caption, /#espresso/);
  const again = acceptSuggestion({
    caption: first.caption,
    tags: first.tags,
    platform: "instagram",
    suggestion: { kind: "hashtag", value: "#espresso" },
  });
  assert.equal(again.caption, first.caption);
  const youtube = acceptSuggestion({
    caption: "How we roast",
    tags: [],
    platform: "youtube",
    suggestion: { kind: "keyword", value: "roast" },
  });
  assert.deepEqual(youtube.tags, ["roast"]);
  const mentioned = acceptSuggestion({
    caption: "See you Saturday",
    platform: "facebook",
    suggestion: { kind: "mention", value: "@acmecoffee" },
  });
  assert.match(mentioned.caption, /@acmecoffee/);
  const hidden = dismissSuggestion([], "#latte");
  const ranked = rankComposerSuggestions({
    text: "Saturday espresso and oat milk latte",
    platform: "instagram",
    brand,
    memory,
    posts,
    connections,
    dismissed: hidden,
  });
  assert.equal(ranked.hashtags.some((row) => row.value === "#latte"), false);
});

test("web upload validation rejects oversized and unsupported files in plain English", () => {
  assert.throws(() => validateWebUpload({ filename: "notes.pdf", mime: "application/pdf", size: 1200 }), /not supported/);
  assert.throws(() => validateWebUpload({ filename: "clip.mp4", mime: "video/mp4", size: 101 * 1024 * 1024 }), /100 MB/);
  const ok = validateWebUpload({ filename: "latte photo.png", mime: "image/png", size: 2048 });
  assert.equal(ok.mime, "image/png");
  assert.equal(ok.filename.includes(" "), false);
});
