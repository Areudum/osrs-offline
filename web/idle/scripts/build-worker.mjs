#!/usr/bin/env node
/** Bundles runtime/worker.js (the mini Node runtime + bridge) into one browser script. */
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(HERE, "../dist"), "server-worker.js");
await build({
  absWorkingDir: path.join(HERE, ".."),
  entryPoints: [path.join(HERE, "../runtime/worker.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["safari16"],
  outfile: out,
  minify: true,
  sourcemap: false,
  inject: [path.join(HERE, "../runtime/globals.js")],
  define: { global: "self" },
  alias: { assert: "assert",  stream: "stream-browserify", crypto: "crypto-browserify", zlib: "browserify-zlib", path: "path-browserify", util: "util", events: "events", buffer: "buffer", string_decoder: "string_decoder", vm: path.join(HERE, "../runtime/empty.js") },
  logLevel: "info",
});
