// Reports the TypeScript vs Rust line share of the app source.
// Usage: npm run lang:split
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const SKIP = new Set(["node_modules", "target", "dist", "gen", ".git", "build"]);
const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path);
    else files.push(path);
  }
};
walk(process.cwd());

const lines = (extensions) =>
  files
    .filter((file) => extensions.includes(extname(file)))
    .reduce((sum, file) => sum + readFileSync(file, "utf8").split("\n").length, 0);

const ts = lines([".ts", ".tsx"]);
const rs = lines([".rs"]);
const total = ts + rs;
const pct = (value) => `${((value / total) * 100).toFixed(1)}%`;

console.log(`TypeScript : ${ts.toLocaleString()} lines (${pct(ts)})`);
console.log(`Rust       : ${rs.toLocaleString()} lines (${pct(rs)})`);
console.log(`Total      : ${total.toLocaleString()} lines`);
if (rs / total < 0.3) {
  console.log(`Gap to 30% Rust: ~${Math.round((ts * 0.3) / 0.7 - rs).toLocaleString()} more Rust lines`);
}
