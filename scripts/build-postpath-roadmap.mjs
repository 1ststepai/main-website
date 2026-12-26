import { writeRoadmapArtifacts } from "./postpath-roadmap.mjs";

const data = writeRoadmapArtifacts();
console.log(`Wrote PostPath roadmap for ${data.lastUpdated} with ${data.items.length} items and ${data.recentlyShipped.length} recently shipped entries.`);
