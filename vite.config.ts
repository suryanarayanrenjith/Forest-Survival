import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// ── WebAssembly bakery (wasm/assembly → src/wasm/bakery*.wasm) ──────────────
// The texture/audio bake kernels are AssemblyScript, compiled as PART OF the
// Vite build — so Vercel (Node-only image) builds them from source, nothing
// binary is committed, and the files are gitignored:
//   • `vite build` (npm run build): ALWAYS compiles fresh modules first.
//   • `vite` (npm run dev): compiles first if a module is missing or older
//     than its sources, then recompiles + reloads whenever a source changes.
// Vite then fingerprints them into dist/assets like any other asset.
//
// UNIVERSAL: two modules from the same source. The SIMD build is the fast
// path; the MVP build turns EVERY post-1.0 feature off (no SIMD, bulk memory,
// sign-extension, saturating float→int or mutable-global imports), so it runs
// on any engine that has WebAssembly at all — old iOS Safari, Android
// WebViews, embedded browsers. bakeryCore.ts feature-detects and picks one.
const BAKERY_SRC_DIR = 'wasm/assembly'
const BAKERY_ENTRY = `${BAKERY_SRC_DIR}/bakery.ts`
const BAKERY_BUILDS = [
  { out: 'src/wasm/bakery.wasm', flags: ['--enable', 'simd'] },
  { out: 'src/wasm/bakery-mvp.wasm', flags: ['--disable', 'mutable-globals,sign-extension,nontrapping-f2i,bulk-memory'] },
] as const

async function compileBakery(root: string): Promise<void> {
  const { default: asc } = await import('assemblyscript/asc')
  for (const b of BAKERY_BUILDS) {
    const stdout = asc.createMemoryStream()
    const stderr = asc.createMemoryStream()
    const { error } = await asc.main([
      BAKERY_ENTRY, '-o', b.out, '--baseDir', root,
      '-O3', '--runtime', 'stub', '--noAssert', ...b.flags,
    ], { stdout, stderr })
    if (error) throw new Error(`[bakery] AssemblyScript build failed (${b.out}):\n${stderr.toString() || error.message}`)
  }
}

/** True when a compiled module is missing or older than any kernel source. */
function bakeryStale(root: string): boolean {
  const dir = path.join(root, BAKERY_SRC_DIR)
  return BAKERY_BUILDS.some(({ out }) => {
    const file = path.join(root, out)
    if (!fs.existsSync(file)) return true
    const built = fs.statSync(file).mtimeMs
    return fs.readdirSync(dir).some((f) => f.endsWith('.ts') && fs.statSync(path.join(dir, f)).mtimeMs > built)
  })
}

function bakeryWasm(): Plugin {
  let root = process.cwd()
  let isBuild = false
  return {
    name: 'forest-survival:bakery-wasm',
    enforce: 'pre',
    configResolved(cfg) {
      root = cfg.root
      isBuild = cfg.command === 'build'
    },
    async buildStart() {
      if (isBuild || bakeryStale(root)) await compileBakery(root)
    },
    configureServer(server) {
      const srcDir = path.join(root, BAKERY_SRC_DIR)
      const outFiles = BAKERY_BUILDS.map(({ out }) => path.join(root, out))
      server.watcher.add(srcDir)
      const rebuild = (file: string) => {
        const f = path.resolve(file)
        const isSource = !path.relative(srcDir, f).startsWith('..') && f.endsWith('.ts')
        const isOutput = outFiles.includes(f)
        if (!isSource && !isOutput) return
        // An output only matters when it was DELETED (rebuild it); its own
        // writes come from us.
        if (isOutput && fs.existsSync(f)) return
        compileBakery(root).then(
          () => server.ws.send({ type: 'full-reload' }),
          (err: Error) => server.config.logger.error(err.message),
        )
      }
      server.watcher.on('change', rebuild)
      server.watcher.on('add', rebuild)
      server.watcher.on('unlink', rebuild)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // Production builds drop console.log / info / debug / warn calls (dev keeps
  // them all). console.error stays: it only fires on genuine failures, and the
  // ErrorBoundary / lobby / save errors are what a bug report needs.
  esbuild: command === 'build'
    ? { pure: ['console.log', 'console.info', 'console.debug', 'console.warn'] }
    : undefined,
  plugins: [
    bakeryWasm(),
    react({
      babel: {
        plugins: [['babel-plugin-react-compiler']],
        // App.tsx is a single ~500KB+ module (the whole game engine lives in
        // one file). That trips @babel/generator's `compact: "auto"` heuristic,
        // which deoptimises its output formatting and logs a
        // "[BABEL] Note: ...has deoptimised the styling..." line on every build.
        // Setting `compact` explicitly for just that file stops the heuristic
        // (and the note). It only changes whitespace in Babel's intermediate
        // output — Vite minifies for production anyway — so there is ZERO effect
        // on game logic or runtime behaviour.
        overrides: [
          {
            test: /App\.tsx$/,
            compact: true,
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: [
      // The story voice worker (Kokoro TTS via transformers.js) runs ONNX
      // Runtime on its WASM backend only: point the bare import at the
      // WASM-only build (11 MB binary) instead of the WebGPU/JSEP build (21 MB).
      // Nothing else in the app imports onnxruntime-web.
      { find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' },
    ],
  },
  build: {
    // Rapier physics is a single WASM-embedding module (~2MB minified) that
    // cannot be subdivided — and it is only fetched lazily when a solo-mode
    // death ragdoll first needs it, so it never delays page load. The limit
    // sits just above it so real regressions in eagerly-loaded chunks still
    // trip the warning.
    chunkSizeWarningLimit: 2100,
    rollupOptions: {
      output: {
        manualChunks: {
          'three': ['three'],
          'peerjs': ['peerjs'],
          // Splitting the framework + backend client out of the app chunk
          // keeps the game-code chunk smaller and lets browsers keep cached
          // vendor bytes across game updates (these change far less often).
          'react-vendor': ['react', 'react-dom', 'react-dom/client'],
          // These packages only expose subpath entries — list the ones the
          // app actually imports (a bare 'convex'/'@convex-dev/auth' fails
          // to resolve at build time).
          'convex': ['convex/react', 'convex/server', 'convex/values', '@convex-dev/auth/react'],
        },
      },
    },
  },
}))
