// 화면 버튼·단축키와 프로그램(러스트) 쪽 연결.
import { Viewer, ModelError } from './viewer.js';

const $ = (id) => document.getElementById(id);
const num = (n) => Math.round(n).toLocaleString('ko-KR');
const SPEEDS = [1, 1.5, 2, 0.25, 0.5];
const send = (cmd, extra) => globalThis.ipc?.postMessage(JSON.stringify({ cmd, ...extra }));

let viewer = null;
let current = null;
let request = 0;
let seeking = false;

function boot() {
  try {
    viewer = new Viewer($('view'), { onFrame: updateTime, onTransform: showTransform });
  } catch (e) {
    console.error(e);
    $('emptyText').textContent = '이 컴퓨터에서 3D 화면(WebGL2)을 켤 수 없어요. 그래픽 드라이버를 업데이트해 주세요.';
    $('openBig').hidden = $('open').hidden = true;
    globalThis.__booted = true;
    send('report', { text: 'WebGL2 시작 실패\n' + (e?.stack || e) + '\n' + navigator.userAgent });
    return;
  }
  wire();
  layout();
  viewer.start();
  globalThis.__booted = true;
  send('ready');
}

function wire() {
  addEventListener('resize', layout);
  addEventListener('contextmenu', (e) => e.preventDefault());
  for (const t of ['dragover', 'drop']) addEventListener(t, (e) => e.preventDefault());
  addEventListener('keydown', onKey);
  for (const t of ['keydown', 'keyup']) addEventListener(t, (e) => { if (e.key === 'Control') viewer.setSnap(t === 'keydown'); });
  addEventListener('blur', () => viewer.setSnap(false));
  $('view').addEventListener('webglcontextrestored', () => viewer.contextRestored());
  // 버튼을 누른 뒤 스페이스가 그 버튼을 또 누르지 않게 한다.
  addEventListener('click', (e) => { if (e.detail) e.target.closest?.('button')?.blur(); });

  $('open').onclick = $('openBig').onclick = () => send('pick');
  $('reset').onclick = () => viewer.resetView();
  document.querySelectorAll('[data-panel]').forEach((b) => { b.onclick = () => panel($(b.dataset.panel).hidden ? b.dataset.panel : null); });
  document.querySelectorAll('[data-gizmo]').forEach((b) => { b.onclick = () => gizmo(b.dataset.gizmo); });
  $('xfReset').onclick = () => viewer.resetTransform();
  $('toastClose').onclick = () => { $('toast').hidden = true; };

  $('play').onclick = togglePlay;
  $('clip').onchange = () => { viewer.selectClip(+$('clip').value); $('clip').blur(); syncPlay(); };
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
  seek.addEventListener('change', () => { seeking = false; viewer.playing = resume; seek.blur(); syncPlay(); });

  document.querySelectorAll('[data-set]').forEach((el) => {
    el.onchange = () => { viewer.applySettings({ [el.dataset.set]: el.checked }); el.blur(); };
  });
  document.querySelectorAll('[data-bg]').forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll('[data-bg]').forEach((b) => b.classList.toggle('on', b === el));
      viewer.applySettings({ background: el.dataset.bg });
    };
  });
  $('exposure').oninput = () => viewer.applySettings({ exposure: $('exposure').value / 100 });
}

// 한글 입력 상태에서도 되도록 글자가 아니라 자판 위치(code)로 본다.
function onKey(e) {
  if (e.isComposing && e.key !== 'Process') return;
  const ctrl = e.ctrlKey || e.metaKey;
  let hit = true;
  if (ctrl && e.code === 'KeyO') send('pick');
  else if (e.code === 'F5' || (ctrl && e.code === 'KeyR')) send('reload');
  else if (ctrl || e.altKey) hit = false;
  else if (e.code === 'Escape') { if (!$('toast').hidden) $('toast').hidden = true; else panel(null); }
  else if (!current) hit = false;
  else if (e.code === 'Space') { if (!e.repeat) togglePlay(); }
  else if (e.code === 'KeyF') viewer.resetView();
  else if (e.code === 'KeyQ') gizmo('');
  else if (e.code === 'KeyW') gizmo('translate');
  else if (e.code === 'KeyE') gizmo('rotate');
  else if (e.code === 'KeyR') gizmo('scale');
  else if (e.code === 'KeyI') panel($('infoPanel').hidden ? 'infoPanel' : null);
  else hit = false;
  if (hit) e.preventDefault();
}

function gizmo(mode) {
  document.querySelectorAll('[data-gizmo]').forEach((b) => b.classList.toggle('on', b.dataset.gizmo === mode));
  viewer.setGizmo(mode || null);
  $('xform').hidden = !mode;
  showTransform(viewer.transform);
}

function showTransform(t) {
  const put = (id, values, unit, digits) => values.forEach((v, i) => {
    const text = v.toFixed(digits);
    $(id).cells[i + 1].textContent = (/^-0(\.0+)?$/.test(text) ? text.slice(1) : text) + unit;
  });
  const small = viewer.radius < 0.1 ? 4 : viewer.radius < 1 ? 3 : 2;
  put('xfMove', t.move, '', small);
  put('xfRotate', t.rotate, '°', 1);
  put('xfScale', t.scale, '', 2);
}

function layout() {
  viewer.setSize(innerWidth, innerHeight, { top: $('top').offsetHeight, bottom: $('anim').hidden ? 0 : $('anim').offsetHeight });
}

function panel(id) {
  document.querySelectorAll('[data-panel]').forEach((b) => {
    b.classList.toggle('on', b.dataset.panel === id);
    $(b.dataset.panel).hidden = b.dataset.panel !== id;
  });
}

function toast(text) {
  $('toastText').textContent = text;
  $('toast').hidden = false;
}

function togglePlay() {
  if (!viewer.action) return;
  viewer.playing = !viewer.playing;
  syncPlay();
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
    ['파일', name],
    ['용량', bytes(size)],
    ['삼각형', num(info.triangles)],
    ['정점', num(info.vertices)],
    ['메시', num(info.meshes)],
    ['재질', num(info.materials)],
    ['텍스처', info.textures ? `${num(info.textures)}장${info.maxTexture ? `, 가장 큰 것 ${info.maxTexture}px` : ''}` : '없음'],
    ['뼈', info.bones ? num(info.bones) + '개' : '없음'],
  ];
  if (info.morphs) rows.push(['셰이프 키', num(info.morphs) + '개']);
  rows.push(['애니메이션', info.clips.length ? info.clips.map((c) => `${c.name}\u00a0${c.duration.toFixed(1)}초`).join('\n') : '없음']);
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

globalThis.App = {
  // 프로그램이 파일을 넘길 때 부른다 (실행 파라미터, 열기, 끌어다 놓기, 다시 읽기).
  async open(url, name) {
    const mine = ++request;
    $('toast').hidden = true;
    $('empty').hidden = true;
    $('busy').hidden = false;
    $('busyText').textContent = '여는 중';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new ModelError((await res.text()) || '파일을 읽지 못했어요.');
      const buffer = await res.arrayBuffer();
      if (mine !== request) return;
      const total = buffer.byteLength;
      const info = await viewer.load(buffer);
      if (mine !== request || !info) return;
      current = { name, info };
      send('opened', { name });
      $('name').textContent = name;
      $('sub').textContent = `삼각형 ${num(info.triangles)}개 · ${bytes(total)}`;
      $('clip').replaceChildren(...info.clips.map((c, i) => new Option(c.name, i)));
      if (info.clips.length) $('clip').value = info.clipIndex;
      $('anim').hidden = !info.clips.length;
      $('boneRow').hidden = !info.bones;
      $('modelTools').hidden = false;
      showInfo(info, name, total);
      showTransform(viewer.transform);
      syncPlay();
      layout();
      viewer.resetView();
      if (!info.meshes) toast(name + '\n파일 안에 보이는 모델이 없어요.');
    } catch (e) {
      if (mine !== request) return;
      console.error(e);
      toast(name + '\n' + (e instanceof ModelError ? e.message
        : e instanceof RangeError ? '파일이 너무 커서 메모리가 모자라요.'
        : '파일이 깨졌거나 지원하지 않는 형식이라 열 수 없어요.\n' + (e?.message || e)));
    } finally {
      if (mine === request) {
        $('busy').hidden = true;
        $('empty').hidden = !!current;
      }
    }
  },
  error(text) { toast(text); },
  drag(on) { $('drop').hidden = !on; },
};
boot();
