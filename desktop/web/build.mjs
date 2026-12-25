// 화면 쪽 코드를 dist/ 로 묶는다. 실행 파일이 이 폴더를 통째로 품는다: npm ci && node build.mjs
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist');
const jsm = join(here, 'node_modules/three/examples/jsm');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(here, 'src/main.js')], outfile: join(out, 'viewer.js'),
  bundle: true, minify: true, format: 'iife', target: ['chrome94', 'safari16'], legalComments: 'eof',
  define: { 'import.meta.url': 'location.href' },
});
for (const f of ['index.html', 'style.css']) cpSync(join(here, f), join(out, f));
for (const f of ['draco_wasm_wrapper.js', 'draco_decoder.wasm']) cpSync(join(jsm, 'libs/draco/gltf', f), join(out, 'libs/draco/gltf', f));
for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm']) cpSync(join(jsm, 'libs/basis', f), join(out, 'libs/basis', f));
