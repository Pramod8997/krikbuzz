import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const FORBIDDEN_UI_RE = /dangerouslySetInnerHTML|VITE_(?:GEMINI_API_KEY|JWT_SECRET|VAPID_PRIVATE_KEY|DATABASE_URL|REDIS_URL)/;

const errors = [];

function walk(dir, onFile) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, onFile);
    else if (/\.(ts|tsx|css|html|mjs)$/.test(entry.name)) onFile(full);
  }
}

walk("apps/web/src", (file) => {
  const txt = readFileSync(file, "utf8");
  if (EMOJI_RE.test(txt)) errors.push(`Emoji found in ${file}`);
  if (FORBIDDEN_UI_RE.test(txt)) errors.push(`Forbidden pattern in ${file}`);
});

walk("apps/api/src", (file) => {
  const txt = readFileSync(file, "utf8");
  if (EMOJI_RE.test(txt)) errors.push(`Emoji found in ${file}`);
});

for (const legacy of ["apps/web/tailwind.config.js", "apps/web/tailwind.config.ts", "apps/web/postcss.config.js"]) {
  if (existsSync(legacy)) errors.push(`Legacy Tailwind config forbidden: ${legacy}`);
}

if (errors.length > 0) {
  console.error("Lint failed:\n" + errors.join("\n"));
  process.exit(1);
}
console.log("Lint passed: zero emojis, zero dangerous patterns, Tailwind v4 clean.");
