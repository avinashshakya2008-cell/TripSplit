const fs = require("fs"), esbuild = require("esbuild");
const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) { console.error("Set SUPABASE_URL and SUPABASE_ANON_KEY"); process.exit(1); }
fs.rmSync("dist", { recursive: true, force: true });
fs.cpSync("public", "dist", { recursive: true });
esbuild.buildSync({ entryPoints: ["lib/money.ts"], format: "esm", outfile: "dist/money.js" });
fs.writeFileSync("dist/config.js",
  `export const SUPABASE_URL=${JSON.stringify(SUPABASE_URL)};export const SUPABASE_ANON_KEY=${JSON.stringify(SUPABASE_ANON_KEY)};`);
console.log("built dist/");
