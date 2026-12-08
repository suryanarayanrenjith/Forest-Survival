#!/usr/bin/env node
/**
 * Bake the story's voice-over: every scripted line + squad bark, rendered
 * offline with the same Kokoro-82M voices the game uses live, written to
 * public/voice/<id>.mp3 + public/voice/manifest.json.
 *
 *   npm run voice:bake               bake what's missing (resumable)
 *   npm run voice:bake -- --dry      count only (lines, minutes, size)
 *   npm run voice:bake -- --prune    also delete files no line uses any more
 *   npm run voice:bake -- --live     also bake the wounded readings of radio/chatter
 *                                    lines (~90 more minutes; the game otherwise
 *                                    performs the plain reading in that mood)
 *   npm run voice:bake -- --limit=40 bake at most N new lines this run
 *   npm run voice:bake -- --dry --list=lines.json   dump every line (id/who/mood/text)
 *
 * Needs network once for the model (~326 MB fp32, cached under
 * node_modules/.cache/voice-bake). Re-run whenever story text, a mood, or
 * the cast in src/story/voiceKeys.ts changes: lines are content-addressed, so
 * only new/changed lines are rendered.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));
const opt = (name) => [...args].find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const DRY = args.has('--dry');
const PRUNE = args.has('--prune');
const LIVE = args.has('--live');
const BARKS = !args.has('--no-barks');
const LIMIT = Number(opt('limit') ?? Infinity);
const OUT = path.join(root, 'public', 'voice');
/** Cutscenes get a little more bitrate; radio, chatter and barks are band-limited in play anyway. */
const kbpsFor = (kind) => (kind === 'cut' ? 48 : 40);

// 1 ── Enumerate (bundle the TS enumerator with esbuild; CharacterModels pulls three.js → stub it).
const esbuild = require('esbuild');
const bundle = path.join(os.tmpdir(), `voice-bake-lines-${process.pid}.cjs`);
await esbuild.build({
  entryPoints: [path.join(root, 'scripts', 'voice-bake', 'lines.ts')],
  bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'warning',
  plugins: [{
    name: 'stub-character-models',
    setup(b) {
      b.onResolve({ filter: /utils\/CharacterModels$/ }, () => ({ path: 'character-models', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: "export const CLASS_IDS = ['ranger','scout','heavy','operative','pyro','medic','engineer','phantom'];",
        loader: 'ts',
      }));
    },
  }],
});
const L = require(bundle);
fs.rmSync(bundle, { force: true });
const { lines, stats } = L.collect({ live: LIVE, barks: BARKS });
const estSec = lines.reduce((n, l) => n + l.text.length / 14.5, 0);
const estBytes = lines.reduce((n, l) => n + (l.text.length / 14.5) * kbpsFor(l.kind) * 125, 0);
console.log(`lines ${lines.length} (${Object.entries(stats).filter(([k]) => !k.endsWith('Chars')).map(([k, v]) => `${k} ${v}`).join(', ')})`);
console.log(`≈ ${(estSec / 60).toFixed(1)} min of speech · ≈ ${(estBytes / 1048576).toFixed(1)} MB`);

fs.mkdirSync(OUT, { recursive: true });
const have = new Set(fs.readdirSync(OUT).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)));
const want = new Set(lines.map((l) => l.id));
const todo = lines.filter((l) => !have.has(l.id));
const orphans = [...have].filter((id) => !want.has(id));
console.log(`baked ${lines.length - todo.length} · to bake ${todo.length} · orphaned ${orphans.length}`);

function writeManifest() {
  const ids = fs.readdirSync(OUT).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)).filter((id) => want.has(id)).sort();
  const m = { gen: L.BAKE_GEN, count: ids.length, ids };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(m) + '\n');
  return ids.length;
}

const LIST = opt('list');
if (LIST) fs.writeFileSync(LIST, JSON.stringify(lines.map(({ id, who, mood, text, kind }) => ({ id, who, mood, text, kind, baked: have.has(id) })), null, 1));
if (DRY) process.exit(0);
if (PRUNE) for (const id of orphans) fs.rmSync(path.join(OUT, `${id}.mp3`));

// 2 ── Synthesise + encode what's missing.
if (todo.length) {
  const { KokoroTTS } = await import('kokoro-js');
  const { env } = await import('@huggingface/transformers');
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  env.cacheDir = path.join(root, 'node_modules', '.cache', 'voice-bake');
  env.allowLocalModels = false;
  console.log('loading Kokoro-82M (fp32)…');
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' });
  const n = Math.min(todo.length, LIMIT);
  const t0 = Date.now();
  let audioSec = 0, bytes = 0;
  for (let i = 0; i < n; i++) {
    const l = todo[i];
    const cast = L.NEURAL_CAST[l.who];
    const a = await tts.generate(l.text, { voice: cast.voice, speed: L.paceFor(l.who, l.mood) });
    const pcm = a.audio instanceof Float32Array ? a.audio : Float32Array.from(a.audio);
    const rate = a.sampling_rate;
    const [s, e] = L.trimSpan(pcm, rate);
    const g = L.levelGain(pcm);
    const clip = pcm.subarray(s, e);
    const i16 = new Int16Array(clip.length);
    for (let k = 0; k < clip.length; k++) i16[k] = Math.max(-32768, Math.min(32767, Math.round(clip[k] * g * 32767)));
    const enc = new Mp3Encoder(1, rate, kbpsFor(l.kind));
    const parts = [];
    for (let k = 0; k < i16.length; k += 1152) { const b = enc.encodeBuffer(i16.subarray(k, k + 1152)); if (b.length) parts.push(Buffer.from(b)); }
    const tail = enc.flush();
    if (tail.length) parts.push(Buffer.from(tail));
    const mp3 = Buffer.concat(parts);
    fs.writeFileSync(path.join(OUT, `${l.id}.mp3`), mp3);
    audioSec += clip.length / rate;
    bytes += mp3.length;
    if ((i + 1) % 25 === 0 || i === n - 1) {
      const el = (Date.now() - t0) / 1000;
      const eta = (el / (i + 1)) * (n - i - 1);
      console.log(`${i + 1}/${n} · ${(audioSec / 60).toFixed(1)} min audio · ${(bytes / 1048576).toFixed(1)} MB · ${el.toFixed(0)}s elapsed · ETA ${(eta / 60).toFixed(1)} min`);
      writeManifest();
    }
  }
}
console.log(`manifest: ${writeManifest()} lines`);
