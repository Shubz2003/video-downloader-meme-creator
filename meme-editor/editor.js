// The meme editor. Used by index.html and by the Video Downloader + Meme Creator extension's popup.
// createMemeEditor(element, videoBlob, { name, closeLabel, onClose, onSave }) returns { destroy() }.

function paintMeme(ctx, video, texts, caps, barHeight) {
  const { canvas } = ctx;
  const wrap = (line, max) => {
    const out = [];
    let current = '';
    for (const word of line.split(' ')) {
      const next = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(next).width > max) { out.push(current); current = word; }
      else current = next;
    }
    out.push(current);
    return out;
  };

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, barHeight);
  ctx.drawImage(video, 0, barHeight, canvas.width, canvas.height - barHeight);

  for (const t of texts) {
    const size = canvas.width * t.size / 100;
    ctx.font = `${size}px Impact, "Anton", "Arial Black", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const max = canvas.width * 0.94;
    const lines = (caps ? t.value.toUpperCase() : t.value).split('\n').flatMap((line) => wrap(line, max));
    const lineHeight = size * 1.15;
    const x = t.x * canvas.width;
    // Long text near an edge is pushed inward so no line is cut off.
    const half = lines.length * lineHeight / 2;
    const middle = Math.max(half, Math.min(canvas.height - half, t.y * canvas.height));
    let y = middle - (lines.length - 1) * lineHeight / 2;
    const width = Math.min(max, Math.max(...lines.map((l) => ctx.measureText(l).width)));
    t.box = { left: x - width / 2, right: x + width / 2, top: y - lineHeight / 2, bottom: y + (lines.length - 0.5) * lineHeight };
    const dark = parseInt(t.color.slice(1), 16) < 0x333333;
    ctx.lineJoin = 'round';
    ctx.lineWidth = size / 7;
    ctx.strokeStyle = '#000';
    ctx.fillStyle = t.color;
    for (const line of lines) {
      if (!dark) ctx.strokeText(line, x, y, max); // black text needs no black outline
      ctx.fillText(line, x, y, max);
      y += lineHeight;
    }
  }
}

// Small progress notes in the corner, one per meme being saved.
let memeNotes = null;
let memesSaving = 0;
function memeNote() {
  if (!memeNotes?.isConnected) {
    memeNotes = document.createElement('vdownload-saving');
    memeNotes.attachShadow({ mode: 'open' }).innerHTML = `<style>
      :host { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
      div { margin-top: 8px; padding: 10px 14px; border-radius: 8px; background: #111; color: #fff;
        border-left: 4px solid #facc15; font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 4px 16px #0008; }
    </style>`;
    document.documentElement.append(memeNotes);
  }
  const note = document.createElement('div');
  note.setAttribute('role', 'status');
  memeNotes.shadowRoot.append(note);
  return note;
}
const warnBeforeLeaving = (e) => { e.preventDefault(); e.returnValue = ''; };

// The type of an animated picture (GIF, WebP, PNG or AVIF) from its first bytes, or null.
async function animatedType(file) {
  const text = String.fromCharCode(...new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
  if (text.startsWith('GIF8')) return 'image/gif';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP' && text.includes('ANIM')) return 'image/webp';
  if (text.startsWith('\x89PNG') && text.includes('acTL')) return 'image/png';
  if (text.slice(4, 12) === 'ftypavis') return 'image/avif';
  return null;
}

// A still or animated picture as a list of frames, or null if the file is not a picture.
async function loadPicture(file) {
  const type = window.ImageDecoder && await animatedType(file);
  if (type) {
    const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
    await decoder.tracks.ready;
    await decoder.completed;
    const frames = [];
    for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      frames.push({ image: await createImageBitmap(image), ms: (image.duration || 100000) / 1000 });
      image.close();
    }
    decoder.close();
    return frames;
  }
  try {
    return [{ image: await createImageBitmap(file), ms: 0 }];
  } catch {
    return null;
  }
}

// Saves a meme made on a picture: JPG for a still one, GIF for an animated one.
async function savePictureMeme(frames, { texts, caps, width, height, barHeight, name }) {
  const note = memeNote();
  let failed = false;
  note.textContent = 'Saving meme…';
  if (++memesSaving === 1) addEventListener('beforeunload', warnBeforeLeaving);
  try {
    // Saved at the picture's own width; the bar keeps the proportion seen in the editor.
    const w = frames[0].image.width;
    const h = Math.round(w * height / width);
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    const paint = (frame) => paintMeme(ctx, frame.image, texts, caps, Math.round(h * barHeight / height));
    let blob;
    if (frames.length === 1) {
      paint(frames[0]);
      blob = await ctx.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
    } else {
      blob = await encodeGif(w, h, frames.length, async (n) => {
        await new Promise((resolve) => setTimeout(resolve));
        paint(frames[n]);
        return { data: ctx.getImageData(0, 0, w, h).data, delay: Math.max(2, Math.round(frames[n].ms / 10)) };
      }, (part) => { note.textContent = `Saving meme ${Math.round(part * 100)}%. Keep this page open.`; });
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${name}.${frames.length === 1 ? 'jpg' : 'gif'}`;
    link.click();
    note.textContent = 'Meme saved to your Downloads folder.';
  } catch (e) {
    failed = true;
    note.textContent = `Could not save the meme. ${e.message}`;
  } finally {
    if (--memesSaving === 0) removeEventListener('beforeunload', warnBeforeLeaving);
    setTimeout(() => note.remove(), failed ? 30000 : 6000);
  }
}

// Makes the finished GIF while the user does other things, including in other tabs.
// Closing or reloading this page cancels it.
async function saveMemeInBackground(file, { texts, caps, width, height, barHeight, name }) {
  const note = memeNote();
  let failed = false;
  note.textContent = 'Saving meme 0%';
  if (++memesSaving === 1) addEventListener('beforeunload', warnBeforeLeaving);
  try {
    const blob = await videoToGif(file, {
      aspect: () => width / height,
      draw: (ctx, video) => paintMeme(ctx, video, texts, caps, Math.round(ctx.canvas.height * barHeight / height)),
    }, (part) => { note.textContent = `Saving meme ${Math.round(part * 100)}%. Keep this page open.`; });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${name}.gif`;
    link.click();
    note.textContent = 'Meme saved as a GIF in your Downloads folder.';
  } catch (e) {
    failed = true;
    note.textContent = `Could not save the meme. ${e.message}`;
  } finally {
    if (--memesSaving === 0) removeEventListener('beforeunload', warnBeforeLeaving);
    setTimeout(() => note.remove(), failed ? 30000 : 6000);
  }
}
function createMemeEditor(container, file, { name = 'meme', closeLabel = 'Close', onClose, onSave } = {}) {
const root = container.shadowRoot || container.attachShadow({ mode: 'open' });
root.innerHTML = `<style>
  :host { color-scheme: dark; --accent: #facc15; --panel: #1b1b1f; --line: #33333a; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  [hidden] { display: none !important; }
  .meme { font: 15px/1.4 system-ui, sans-serif; color: #eee; text-align: left; }
  button { font: inherit; font-weight: 600; border: 0; border-radius: 8px; padding: 10px 16px; cursor: pointer; background: var(--line); color: #fff; }
  button.primary { background: var(--accent); color: #111; }
  button:disabled { opacity: .5; cursor: default; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  #editor { display: flex; flex-wrap: wrap; gap: 20px; padding: 20px; align-items: flex-start; justify-content: center; }
  #stage { flex: 1 1 380px; max-width: 760px; text-align: center; }
  canvas { max-width: 100%; max-height: 66vh; background: #000; touch-action: none; cursor: move; border-radius: 6px; }
  .bar { display: flex; gap: 10px; align-items: center; margin-top: 10px; }
  #seek { flex: 1; accent-color: var(--accent); }
  aside { flex: 0 1 340px; min-width: 280px; display: flex; flex-direction: column; gap: 12px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px; }
  .card.active { border-color: var(--accent); }
  textarea { width: 100%; resize: vertical; font: inherit; background: #0c0c0e; color: #fff; border: 1px solid var(--line); border-radius: 6px; padding: 8px; }
  .row { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
  .row input[type=range] { flex: 1; accent-color: var(--accent); }
  .row input[type=color] { width: 36px; height: 30px; border: 0; background: none; padding: 0; }
  .row button { padding: 4px 10px; }
  label.check { display: flex; gap: 8px; align-items: center; }
  #status { min-height: 1.4em; margin: 0; color: #bbb; }
</style>
<div id="editor" class="meme">
  <div id="stage">
    <canvas id="canvas" aria-label="Meme preview. Drag text to move it."></canvas>
    <div class="bar">
      <button id="play">Pause</button>
      <input id="seek" type="range" min="0" max="1" step="0.001" value="0" aria-label="Position in video">
    </div>
  </div>
  <aside>
    <div id="texts" style="display:contents"></div>
    <button id="add">+ Add text</button>
    <label class="check"><input id="banner" type="checkbox"> White caption bar on top</label>
    <label class="check"><input id="caps" type="checkbox" checked> ALL CAPS</label>
    <button id="save" class="primary">Save meme</button>
    <button id="other"></button>
    <p id="status" role="status"></p>
  </aside>
</div>`;
const $ = (id) => root.getElementById(id);
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
const video = document.createElement('video');
video.loop = true;
video.playsInline = true;
video.muted = true; // GIF has no sound, so none is played

let texts = [];
let selected = null;
let barHeight = 0;
let alive = true;
let frames = null; // set when editing a picture instead of a video

// The picture to draw right now, or null while loading.
function source() {
  if (!frames) return video.readyState >= 2 ? video : null;
  const length = frames.reduce((sum, f) => sum + f.ms, 0);
  let at = length ? performance.now() % length : 0;
  return (frames.find((f) => (at -= f.ms) < 0) || frames[0]).image;
}
const sourceSize = () => (frames ? frames[0].image : { width: video.videoWidth, height: video.videoHeight });

function resize() {
  // Keep the long side at 1280 or less, and both sides even (required for MP4).
  const { width, height } = sourceSize();
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const even = (n) => Math.round(n / 2) * 2;
  barHeight = $('banner').checked ? even(height * scale * 0.2) : 0;
  canvas.width = even(width * scale);
  canvas.height = even(height * scale) + barHeight;
}

// ---- text boxes ----
function addText(value, x, y) {
  const t = { value, x, y, size: 9, color: '#ffffff', box: null };
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `<textarea rows="2" aria-label="Meme text"></textarea>
    <div class="row">
      <input type="range" min="3" max="20" step="0.5" aria-label="Text size">
      <input type="color" aria-label="Text colour">
      <button aria-label="Delete this text">✕</button>
    </div>`;
  const [area, size, color] = [card.querySelector('textarea'), card.querySelector('[type=range]'), card.querySelector('[type=color]')];
  area.value = value;
  size.value = t.size;
  color.value = t.color;
  area.oninput = () => { t.value = area.value; };
  size.oninput = () => { t.size = Number(size.value); };
  color.oninput = () => { t.color = color.value; };
  card.addEventListener('focusin', () => select(t));
  card.querySelector('button').onclick = () => {
    texts = texts.filter((other) => other !== t);
    card.remove();
  };
  t.card = card;
  t.area = area;
  texts.push(t);
  $('texts').append(card);
  return t;
}
function select(t) {
  selected = t;
  for (const other of texts) other.card.classList.toggle('active', other === t);
}
$('add').onclick = () => { const t = addText('New text', 0.5, 0.5); t.area.focus(); t.area.select(); };
$('banner').onchange = () => {
  resize();
  const first = texts[0];
  if (!first) return;
  // Move the first text into the bar, in black, and back again when the bar is turned off.
  first.y = barHeight ? barHeight / canvas.height / 2 : 0.1;
  first.color = barHeight ? '#000000' : '#ffffff';
  first.card.querySelector('[type=color]').value = first.color;
};

// ---- drawing ----
function draw() {
  if (!alive) return;
  const picture = canvas.width && source();
  if (picture) {
    paintMeme(ctx, picture, texts, $('caps').checked, barHeight);
    if (selected && texts.includes(selected) && selected.box) {
      const b = selected.box;
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#facc15';
      ctx.strokeRect(b.left - 6, b.top, b.right - b.left + 12, b.bottom - b.top);
      ctx.setLineDash([]);
    }
    if (root.activeElement !== $('seek')) $('seek').value = video.currentTime / video.duration || 0;
    $('play').textContent = video.paused ? 'Play' : 'Pause';
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---- dragging ----
let drag = null;
const point = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height };
};
canvas.onpointerdown = (e) => {
  const p = point(e);
  const hit = [...texts].reverse().find((t) => t.box && p.x >= t.box.left && p.x <= t.box.right && p.y >= t.box.top && p.y <= t.box.bottom);
  select(hit || null);
  if (!hit) return;
  drag = { t: hit, dx: hit.x * canvas.width - p.x, dy: hit.y * canvas.height - p.y };
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
  if (!drag) return;
  const p = point(e);
  const clamp = (n) => Math.min(1, Math.max(0, n));
  drag.t.x = clamp((p.x + drag.dx) / canvas.width);
  drag.t.y = clamp((p.y + drag.dy) / canvas.height);
};
canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };

// ---- playback and saving ----
$('play').onclick = () => (video.paused ? video.play() : video.pause());
$('seek').oninput = (e) => { video.currentTime = e.target.value * video.duration; };

const collectJob = () => ({
  texts: texts.map(({ value, x, y, size, color }) => ({ value, x, y, size, color })),
  caps: $('caps').checked,
  width: canvas.width,
  height: canvas.height,
  barHeight,
  name,
});

$('save').onclick = () => {
  if (!frames && !video.videoWidth) {
    $('status').textContent = video.error
      ? 'This browser cannot play this video, so it cannot be made into a meme.'
      : 'The video is still loading. Wait a moment, then press Save meme again.';
    return;
  }
  const job = collectJob();
  if (frames) savePictureMeme(frames, job);
  else saveMemeInBackground(file, job);
  $('status').textContent = 'Saving in the background. You can carry on.';
  onSave?.();
};

const destroy = () => {
  alive = false;
  video.pause();
  URL.revokeObjectURL(video.src);
  root.innerHTML = '';
};
$('other').textContent = closeLabel;
$('other').onclick = () => onClose?.();

const start = () => {
  addText('Top text', 0.5, 0.1);
  addText('Bottom text', 0.5, 0.9);
  resize();
};
video.onerror = () => { $('status').textContent = 'This file cannot be opened, so it cannot be edited.'; };
video.onloadedmetadata = () => {
  start();
  if (video.duration > GIF_MAX_SECONDS) {
    $('status').textContent = `GIFs get very large, so only the first ${GIF_MAX_SECONDS} seconds of this video will be saved.`;
  }
  video.play().catch(() => {});
};
loadPicture(file).catch(() => null).then((picture) => {
  if (!alive) return;
  if (!picture) { video.src = URL.createObjectURL(file); return; }
  frames = picture;
  root.querySelector('.bar').hidden = true;
  start();
});
return { destroy };
}
