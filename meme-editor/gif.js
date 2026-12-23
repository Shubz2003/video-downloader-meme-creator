// Turns a video into an animated GIF at the video's full resolution, with no size limit.
// videoToGif(videoBlob, { aspect, draw }, onProgress) resolves to the GIF blob.
//   aspect(video) -> width / height of the picture; draw(ctx, video) paints one frame onto ctx.
const GIF_FPS = 20;
// A GIF stores every frame as a picture, so size grows with resolution x length. Without limits a 1080p
// minute-long video becomes hundreds of MB. These keep the file reasonable and still sharp.
const GIF_MAX_SIDE = 720; // longest side, in pixels
const GIF_MAX_SECONDS = 30; // only the start of a longer video is used
// A fixed 4x4 pattern that hides colour banding and stays still from frame to frame.
const GIF_DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v - 7.5) * 0.9);

// Picks up to 255 colours that suit this video (median cut). Index 255 is kept for "unchanged".
function gifPalette(samples) {
  const pixels = [];
  for (const data of samples) {
    for (let i = 0; i < data.length; i += 4 * 11) pixels.push([data[i], data[i + 1], data[i + 2]]);
  }
  const describe = (list) => {
    const box = { list, channel: 0, score: 0 };
    for (let c = 0; c < 3; c++) {
      let min = 255;
      let max = 0;
      for (const p of list) { if (p[c] < min) min = p[c]; if (p[c] > max) max = p[c]; }
      const score = (max - min) * Math.sqrt(list.length);
      if (score > box.score) { box.score = score; box.channel = c; }
    }
    return box;
  };
  const boxes = [describe(pixels)];
  while (boxes.length < 255) {
    let best = 0;
    boxes.forEach((b, i) => { if (b.score > boxes[best].score) best = i; });
    const { list, channel, score } = boxes[best];
    if (!score) break;
    list.sort((a, b) => a[channel] - b[channel]);
    const half = list.length >> 1;
    boxes.splice(best, 1, describe(list.slice(0, half)), describe(list.slice(half)));
  }
  const palette = new Uint8Array(768);
  boxes.forEach(({ list }, i) => {
    for (let c = 0; c < 3; c++) palette[i * 3 + c] = list.reduce((sum, p) => sum + p[c], 0) / list.length;
  });
  return { palette, used: boxes.length };
}

// GIF's LZW compression of one frame's palette indexes.
function gifCompress(indexes) {
  const out = [];
  let bits = 0;
  let count = 0;
  let size = 9;
  let next = 258;
  const table = new Map();
  const emit = (code) => {
    bits |= code << count;
    count += size;
    while (count >= 8) { out.push(bits & 255); bits >>= 8; count -= 8; }
  };
  emit(256);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i];
    const key = prefix * 256 + k;
    const code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(256);
      table.clear();
      next = 258;
      size = 9;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(257);
  if (count) out.push(bits & 255);

  // The format wants the data in blocks of at most 255 bytes, then an empty block.
  const blocks = new Uint8Array(out.length + Math.ceil(out.length / 255) + 2);
  blocks[0] = 8;
  let at = 1;
  for (let i = 0; i < out.length; i += 255) {
    const chunk = out.slice(i, i + 255);
    blocks[at++] = chunk.length;
    blocks.set(chunk, at);
    at += chunk.length;
  }
  return blocks;
}

// frame(n) resolves to { data: RGBA pixels of w x h, delay: hundredths of a second }.
async function encodeGif(w, h, total, frame, onProgress = () => {}) {
  const samples = [];
  for (let i = 0; i < 8; i++) samples.push((await frame(Math.floor(total * i / 8))).data);
  const { palette, used } = gifPalette(samples);
  const nearest = new Int16Array(32768).fill(-1);
  const match = (r, g, b) => {
    const key = (r >> 3 << 10) | (g >> 3 << 5) | (b >> 3);
    if (nearest[key] < 0) {
      let best = Infinity;
      for (let i = 0; i < used; i++) {
        const distance = (palette[i * 3] - r) ** 2 + (palette[i * 3 + 1] - g) ** 2 + (palette[i * 3 + 2] - b) ** 2;
        if (distance < best) { best = distance; nearest[key] = i; }
      }
    }
    return nearest[key];
  };

      const word = (n) => [n & 255, n >> 8];
  const header = [...'GIF89a'].map((c) => c.charCodeAt(0));
  const loop = [0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0];
  const parts = [new Uint8Array([...header, ...word(w), ...word(h), 0xf7, 0, 0]), palette, new Uint8Array(loop)];
  const shown = new Uint8Array(w * h);

  for (let n = 0; n < total; n++) {
    const { data, delay } = await frame(n);
    const indexes = new Uint8Array(w * h);
    for (let p = 0; p < indexes.length; p++) {
      const nudge = GIF_DITHER[(p % w & 3) | ((p / w & 3) << 2)];
      const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
      const index = match(clamp(data[p * 4] + nudge), clamp(data[p * 4 + 1] + nudge), clamp(data[p * 4 + 2] + nudge));
      // Pixels that did not change are left transparent, which compresses far better.
      indexes[p] = n && shown[p] === index ? 255 : index;
      shown[p] = index;
    }
    const image = gifCompress(indexes);
    parts.push(new Uint8Array([0x21, 0xf9, 4, n ? 5 : 4, ...word(delay), 255, 0,
      0x2c, 0, 0, 0, 0, ...word(w), ...word(h), 0]), image);
    onProgress((n + 1) / total);
  }
  parts.push(new Uint8Array([0x3b]));
  return new Blob(parts, { type: 'image/gif' });
}

async function videoToGif(blob, { aspect = (v) => v.videoWidth / v.videoHeight, draw, maxSeconds = GIF_MAX_SECONDS, maxSide = GIF_MAX_SIDE } = {}, onProgress = () => {}) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = URL.createObjectURL(blob);
  const wait = (event) => new Promise((resolve, reject) => {
    video.addEventListener(event, resolve, { once: true });
    video.addEventListener('error', () => reject(new Error('This video cannot be played.')), { once: true });
  });

  try {
    await wait('loadeddata');
    const length = video.duration;
    if (!Number.isFinite(length) || length <= 0) throw new Error('The length of this video is unknown.');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const paint = draw || ((c) => c.drawImage(video, 0, 0, c.canvas.width, c.canvas.height));

    // Frames are taken by jumping through the video, so this also works in a hidden tab.
    const frame = async (time) => {
      const target = Math.min(time, length - 0.001);
      if (Math.abs(video.currentTime - target) > 0.0005) {
        const seeked = wait('seeked');
        video.currentTime = target;
        await seeked;
      }
      paint(ctx, video);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const duration = Math.min(length, maxSeconds);
    const long = Math.min(Math.max(video.videoWidth, video.videoHeight), maxSide);
    const ratio = aspect(video);
    canvas.width = Math.round(ratio >= 1 ? long : long * ratio);
    canvas.height = Math.round(ratio >= 1 ? long / ratio : long);
    const fps = GIF_FPS;
    const total = Math.max(1, Math.round(duration * fps));
    return await encodeGif(canvas.width, canvas.height, total, async (n) => ({
      data: await frame(n / fps),
      delay: Math.round((n + 1) * 100 / fps) - Math.round(n * 100 / fps),
    }), onProgress);
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
