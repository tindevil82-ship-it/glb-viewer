// 화면 버튼과 안드로이드 쪽 연결.
import { Viewer, ModelError } from './viewer.js';

const $ = (id) => document.getElementById(id);
const num = (n) => Math.round(n).toLocaleString('ko-KR');
const SPEEDS = [1, 1.5, 2, 0.25, 0.5];

const native = globalThis.Native || { pickFile() {}, ready() {}, report() {} };
let viewer = null;
let current = null;
let request = 0;
let seeking = false;
let toastTimer = 0;

export function boot(options = {}) {
  try {
    viewer = new Viewer($('view'), { ...options, onFrame: updateTime });
  } catch (e) {
    console.error(e);
    $('emptyText').textContent = '이 휴대폰에서 3D 화면을 켤 수 없어요. Play 스토어에서 "Android System WebView"와 Chrome을 업데이트해 주세요.';
    $('openBig').hidden = $('open').hidden = true;
    native.report('WebGL2 시작 실패\n' + (e?.stack || e) + '\n' + navigator.userAgent);
    globalThis.__booted = true;
    return null;
  }
  wire();
  layout();
  if (!options.manual) viewer.start();
  globalThis.__booted = true;
  native.ready();
  return viewer;
}

function wire() {
  addEventListener('resize', layout);
  $('view').addEventListener('webglcontextrestored', () => viewer.contextRestored());
  $('open').onclick = $('openBig').onclick = () => native.pickFile();
  $('reset').onclick = () => viewer.resetView();
  $('showView').onclick = () => sheet('viewSheet');
  $('showInfo').onclick = () => sheet('infoSheet');
  $('shade').onclick = () => sheet(null);
  $('toast').onclick = () => { $('toast').hidden = true; };

  $('play').onclick = () => { viewer.playing = !viewer.playing; syncPlay(); };
  $('clip').onchange = () => { viewer.selectClip(+$('clip').value); syncPlay(); };
  $('speed').onclick = () => {
    viewer.speed = SPEEDS[(SPEEDS.indexOf(viewer.speed) + 1) % SPEEDS.length];
    $('speed').textContent = viewer.speed + '×';
  };
  const seek = $('seek');
  let resume = false;
  seek.addEventListener('input', () => {
    if (!seeking) { seeking = true; resume = viewer.playing; viewer.playing = false; }
    viewer.seek((seek.value / 1000) * viewer.duration);
  });
  seek.addEventListener('change', () => { seeking = false; viewer.playing = resume; syncPlay(); });

  document.querySelectorAll('[data-set]').forEach((el) => {
    el.onchange = () => viewer.applySettings({ [el.dataset.set]: el.checked });
  });
  document.querySelectorAll('[data-bg]').forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll('[data-bg]').forEach((b) => b.classList.toggle('on', b === el));
      viewer.applySettings({ background: el.dataset.bg });
    };
  });
  $('exposure').oninput = () => viewer.applySettings({ exposure: $('exposure').value / 100 });
}

function layout() {
  if (!viewer) return;
  viewer.setSize(innerWidth, innerHeight, {
    top: $('top').offsetHeight || 0,
    bottom: $('bottom').hidden ? 0 : $('bottom').offsetHeight || 0,
  });
}

function sheet(id) {
  for (const s of ['viewSheet', 'infoSheet']) $(s).hidden = s !== id;
  $('shade').hidden = !id;
}

function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 8000);
}

function syncPlay() {
  $('play').classList.toggle('playing', viewer.playing);
  $('play').setAttribute('aria-label', viewer.playing ? '일시 정지' : '재생');
}

function updateTime() {
  if (!viewer?.action) return;
  $('time').textContent = `${viewer.time.toFixed(1)} / ${viewer.duration.toFixed(1)}초`;
  if (!seeking) $('seek').value = viewer.duration ? (viewer.time / viewer.duration) * 1000 : 0;
}

function bytes(n) {
  return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
}

function length(v) {
  return v >= 0.01 ? v.toFixed(2) : v.toPrecision(2);
}

function showInfo(info, name, size) {
  const rows = [
    ['파일', `${name} (${bytes(size)})`],
    ['삼각형', num(info.triangles)],
    ['정점', num(info.vertices)],
    ['메시', num(info.meshes)],
    ['재질', num(info.materials)],
    ['텍스처', info.textures ? `${num(info.textures)}장${info.maxTexture ? `, 가장 큰 것 ${info.maxTexture}px` : ''}` : '없음'],
    ['뼈', info.bones ? num(info.bones) + '개' : '없음'],
  ];
  if (info.morphs) rows.push(['셰이프 키', num(info.morphs) + '개']);
  rows.push(['애니메이션', info.clips.length ? info.clips.map((c) => `${c.name} ${c.duration.toFixed(1)}초`).join('\n') : '없음']);
  rows.push(['크기 (가로×높이×깊이)', info.size.map(length).join(' × ') + ' m']);
  rows.push(['격자 한 칸', `${+info.gridCell.toPrecision(2)} m`]);
  if (info.extensions.length) rows.push(['glTF 확장', info.extensions.join('\n')]);
  if (info.generator) rows.push(['만든 프로그램', info.generator]);
  $('info').replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v; dd.style.whiteSpace = 'pre-line';
    return [dt, dd];
  }));
}

async function download(url, size, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new ModelError('파일을 읽지 못했어요. 파일 열기로 다시 골라 주세요.');
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  // 크기를 알면 한 번만 잡아 두어 큰 파일에서 메모리를 두 배로 쓰지 않는다.
  let buf = new Uint8Array(size > 0 ? size : 1 << 20), at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > buf.length) {
      const bigger = new Uint8Array(Math.max(buf.length * 2, at + value.length));
      bigger.set(buf); buf = bigger;
    }
    buf.set(value, at);
    at += value.length;
    onProgress(at);
  }
  return at === buf.length ? buf.buffer : buf.buffer.slice(0, at);
}

const app = {
  // 안드로이드가 파일을 고르면 부른다.
  async open(url, name, size) {
    const mine = ++request;
    sheet(null);
    $('toast').hidden = true;
    $('empty').hidden = true;
    $('busy').hidden = false;
    $('busyText').textContent = '여는 중';
    try {
      const buffer = await download(url, size, (got) => {
        if (mine === request && size > 0) $('busyText').textContent = `여는 중 ${Math.min(100, Math.floor((got / size) * 100))}%`;
      });
      if (mine !== request) return;
      $('busyText').textContent = '모델 준비 중';
      await new Promise((r) => setTimeout(r, 30));
      const total = buffer.byteLength;
      const info = await viewer.load(buffer);
      if (mine !== request || !info) return;
      current = { name, info };
      $('name').textContent = name;
      $('sub').textContent = `삼각형 ${num(info.triangles)}개 · ${bytes(total)}`;
      $('clip').replaceChildren(...info.clips.map((c, i) => {
        const o = document.createElement('option');
        o.value = i; o.textContent = c.name;
        return o;
      }));
      if (info.clips.length) $('clip').value = info.clipIndex;
      $('anim').hidden = !info.clips.length;
      $('boneRow').hidden = !info.bones;
      $('bottom').hidden = false;
      showInfo(info, name, total);
      syncPlay();
      layout();
      viewer.resetView();
    } catch (e) {
      if (mine !== request) return;
      console.error(e);
      toast(e instanceof ModelError ? e.message
        : e instanceof RangeError ? '파일이 너무 커서 메모리가 모자라요.'
        : '이 파일은 열 수 없어요. (' + (e?.message || e) + ')');
    } finally {
      if (mine === request) {
        $('busy').hidden = true;
        $('empty').hidden = !!current;
      }
    }
  },
  error(text) { toast(text); },
  // 뒤로 가기: 열린 창이 있으면 닫고 true.
  back() {
    if ($('shade').hidden) return false;
    sheet(null);
    return true;
  },
  insets(top, right, bottom, left) {
    const s = document.documentElement.style;
    s.setProperty('--top', top + 'px'); s.setProperty('--right', right + 'px');
    s.setProperty('--bottom', bottom + 'px'); s.setProperty('--left', left + 'px');
    layout();
  },
};
globalThis.App = app;
if (!globalThis.__GLB_TEST__) boot();
else globalThis.__boot = boot;
