import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// ── WebAssembly bakery (wasm/assembly → src/wasm/bakery.wasm) ───────────────
// The texture/audio bake kernels are AssemblyScript, compiled as PART OF the
// Vite build — so Vercel (Node-only image) builds them from source, nothing
// binary is committed, and the file is gitignored:
//   • `vite build` (npm run build): ALWAYS compiles a fresh module first.
//   • `vite` (npm run dev): compiles first if the module is missing or older
//     than its sources, then recompiles + reloads whenever a source changes.
// Vite then fingerprints it into dist/assets like any other asset.
const BAKERY_SRC_DIR = 'wasm/assembly'
const BAKERY_ENTRY = `${BAKERY_SRC_DIR}/bakery.ts`
const BAKERY_OUT = 'src/wasm/bakery.wasm'

async function compileBakery(root: string): Promise<void> {
  const { default: asc } = await import('assemblyscript/asc')
  const stdout = asc.createMemoryStream()
  const stderr = asc.createMemoryStream()
  const { error } = await asc.main([
    BAKERY_ENTRY, '-o', BAKERY_OUT, '--baseDir', root,
    '-O3', '--runtime', 'stub', '--noAssert', '--enable', 'simd',
  ], { stdout, stderr })
  if (error) throw new Error(`[bakery] AssemblyScript build failed:\n${stderr.toString() || error.message}`)
}

/** True when the compiled module is missing or older than any kernel source. */
function bakeryStale(root: string): boolean {
  const out = path.join(root, BAKERY_OUT)
  if (!fs.existsSync(out)) return true
  const built = fs.statSync(out).mtimeMs
  const dir = path.join(root, BAKERY_SRC_DIR)
  return fs.readdirSync(dir).some((f) => f.endsWith('.ts') && fs.statSync(path.join(dir, f)).mtimeMs > built)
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
      const outFile = path.join(root, BAKERY_OUT)
      server.watcher.add(srcDir)
      const rebuild = (file: string) => {
        const f = path.resolve(file)
        const isSource = !path.relative(srcDir, f).startsWith('..') && f.endsWith('.ts')
        if (!isSource && f !== outFile) return
        if (f === outFile && fs.existsSync(outFile)) return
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
