import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import nextEnv from "@next/env";

// Load .env files the same way Next does (.env.local over .env; variables
// already in the environment, as on Vercel, win over both).
nextEnv.loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });

// Public Storage URL for per-site config files; without it the loader falls
// back to /api/widget/config.
const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
const configCdn = supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/widget-config` : "";
if (!configCdn) console.warn("NEXT_PUBLIC_SUPABASE_URL is not set: widget config will load from the API only.");

const common = {
  bundle: true,
  minify: true,
  platform: "browser",
  target: ["es2018"],
  legalComments: "none",
};

await build({
  ...common,
  entryPoints: ["widget/loader.ts"],
  outfile: "public/widget.js",
  format: "iife",
  define: { __CROLYO_CONFIG_CDN__: JSON.stringify(configCdn) },
});

await build({
  ...common,
  entryPoints: ["widget/chat.tsx"],
  outfile: "public/widget-chat.js",
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "preact",
});

const runtimeBytes = gzipSync(readFileSync("public/widget-chat.js")).byteLength;
const limit = 100 * 1024;
if (runtimeBytes > limit) {
  throw new Error(`Widget runtime is ${runtimeBytes} bytes gzipped; limit is ${limit}.`);
}

console.log(`Widget runtime: ${runtimeBytes} bytes gzipped (limit ${limit}).`);
