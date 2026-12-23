// Draws a Download button over every video and GIF.
(() => {
  const MIN_W = 100;
  const MIN_H = 70;
  const buttons = new Map(); // media element -> button

  // All buttons live in one shadow root, so page CSS can't restyle them and page layout isn't touched.
  const host = document.createElement('vdownload-ui');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host { all: initial; }
    button { border: 0; cursor: pointer; font: 600 14px/1 system-ui, sans-serif; color: #fff; }
    .group { position: fixed; z-index: 2147483647; display: flex; gap: 6px; }
    .group[hidden] { display: none; }
    .modal { position: fixed; inset: 0; z-index: 2147483647; background: #000c; overflow: auto; overscroll-behavior: contain; }
    .box { max-width: 1140px; margin: 3vh auto; background: #111113; border: 1px solid #33333a; border-radius: 12px; }
    .dl { background: #facc15; color: #111; border-radius: 50%; width: 26px; height: 26px; padding: 0;
      display: flex; align-items: center; justify-content: center; font-size: 9px; box-shadow: 0 1px 4px #0006; }
    .dl svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2.5;
      stroke-linecap: round; stroke-linejoin: round; }
    .dl:hover, .dl:focus-visible { background: #eab308; }
    .dl[hidden] { display: none; }
    .toast { position: fixed; z-index: 2147483647; background: #111; color: #fff; border-radius: 8px;
      font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 4px 16px #0008; }
    .toast { left: 50%; bottom: 24px; transform: translateX(-50%); padding: 10px 16px; max-width: 80vw; }
  </style>`;

  const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/></svg>';
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>';

  const isGif = (el) => el.tagName === 'IMG' && /\.gif(\?|#|$)|^data:image\/gif/i.test(el.currentSrc || el.src);

  // RedGifs shows most items as still thumbnails, but tags each one with its ID, which names the stream.
  const isRedgifs = /(^|\.)redgifs\.com$/.test(location.hostname);
  const ITEM = '[data-feed-item-id]';

  // Narrows the streams a page loaded down to the ones named in this video's own markup.
  function matching(el, found) {
    const hints = [];
    for (let node = el, i = 0; node && node !== document.body && i < 8; node = node.parentElement, i++) {
      for (const a of node.attributes) {
        if (/^(id|poster|href|data-)/.test(a.name)) hints.push(...a.value.toLowerCase().split(/[^a-z0-9]+/));
      }
      const words = new Set(hints.filter((w) => w.length >= 8));
      const hits = found.filter((m) => new URL(m.url).pathname.toLowerCase().split(/[^a-z0-9]+/).some((w) => words.has(w)));
      if (hits.length) return hits;
    }
    return found;
  }

  function findMedia(node, out) {
    if (isRedgifs) {
      for (const item of document.querySelectorAll(ITEM)) if (item.querySelector('video, img')) out.add(item);
      return out;
    }
    for (const el of node.querySelectorAll('*')) {
      if (el.tagName === 'VIDEO' || el.tagName === 'IMG') out.add(el);
      if (el.shadowRoot && el !== host) findMedia(el.shadowRoot, out);
    }
    return out;
  }

  // True when a popup, header or similar sits over that spot. A player's own overlays are about its
  // size or smaller; whatever covers it from elsewhere on the page is bigger.
  function covered(el, r, x, y) {
    const top = el.getRootNode().elementsFromPoint(x, y).find((n) => n !== host);
    if (!top || el.contains(top) || top.contains(el)) return false;
    let branch = top;
    while (branch.parentElement && !branch.parentElement.contains(el)) branch = branch.parentElement;
    const b = branch.getBoundingClientRect();
    return b.width > r.width * 1.3 || b.height > r.height * 1.3;
  }

  // The sharpest version of a picture: a linked original, else the biggest one the page offers.
  function imageSource(img) {
    const linked = img.closest('a[href]')?.href;
    if (linked && /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i.test(linked)) return linked;
    const sizes = (img.srcset || '').split(/,\s+/).map((entry) => entry.trim().split(/\s+/))
      .filter(([, width]) => /^\d+w$/.test(width || ''));
    sizes.sort((a, b) => parseInt(b[1], 10) - parseInt(a[1], 10));
    return sizes.length ? new URL(sizes[0][0], document.baseURI).href : img.currentSrc || img.src;
  }

  // A still image lying under a video is its poster or backdrop; the video already has buttons.
  function behindVideo(img, r) {
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    for (const other of buttons.keys()) {
      if (other.tagName !== 'VIDEO') continue;
      const v = other.getBoundingClientRect();
      if (v.width >= MIN_W && v.height >= MIN_H && x > v.left && x < v.right && y > v.top && y < v.bottom) return true;
    }
    return false;
  }

  function place(el, btn) {
    const r = el.getBoundingClientRect();
    // Plain images need to be larger, so icons, avatars and logos are left alone.
    const still = el.tagName === 'IMG' && !isGif(el);
    const visible = r.width >= (still ? 150 : MIN_W) && r.height >= (still ? 120 : MIN_H) && !(still && behindVideo(el, r)) && r.bottom > 40 && r.top < innerHeight &&
      r.right > 0 && r.left < innerWidth && el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
    btn.style.display = visible ? '' : 'none';
    if (!visible) return;
    // The clip button is only offered on videos longer than the clip.
    const video = el.tagName === 'VIDEO' ? el : el.querySelector?.('video');
    btn.clip.hidden = !(video && Number.isFinite(video.duration) && video.duration > CLIP_SECONDS + 0.5);
    btn.style.top = `${Math.max(r.top, 0) + 8}px`;
    btn.style.left = `${Math.min(r.right, innerWidth) - btn.offsetWidth - 8}px`;
    const b = btn.getBoundingClientRect();
    if (covered(el, r, b.left + b.width / 2, b.top + b.height / 2)) btn.style.display = 'none';
  }

  let pending = false;
  function reposition() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      buttons.forEach((btn, el) => place(el, btn));
    });
  }

  function scan() {
    const media = findMedia(document, new Set());
    for (const [el, btn] of buttons) {
      if (!media.has(el)) { btn.remove(); buttons.delete(el); }
    }
    for (const el of media) {
      if (buttons.has(el)) continue;
      const group = document.createElement('div');
      group.className = 'group';
      group.style.display = 'none';
      // Keep the click from reaching the page (which might open a post or pause the video).
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'touchstart']) {
        group.addEventListener(type, (e) => e.stopPropagation());
      }
      const add = (label, icon, action) => {
        const btn = document.createElement('button');
        btn.className = 'dl';
        btn.innerHTML = icon;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick(el, btn, action).catch(() => toast('Something went wrong. Reload the page and try again.'));
        });
        group.append(btn);
        return btn;
      };
      add('Download', ICON, download);
      add('Edit', PENCIL, edit);
      group.clip = add(`Download only the first ${CLIP_SECONDS} seconds`, `${CLIP_SECONDS}s`, (url, kind, btn, id, audio) => download(url, kind, btn, id, audio, CLIP_SECONDS));
      root.append(group);
      buttons.set(el, group);
    }
    if (buttons.size && !host.isConnected) document.documentElement.append(host);
    reposition();
  }

  let toastTimer;
  function toast(text) {
    root.querySelector('.toast')?.remove();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    root.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 4000);
  }

  function fileName(url, kind, id) {
    const title = (id || document.title || location.hostname || 'video')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80) || 'video';
    const ext = url.match(/\.(mp4|webm|mov|m4v|mkv|ogv|gif|jpe?g|png|webp|avif)(?=\?|#|$)/i)?.[1].toLowerCase() ||
      (kind === 'gif' ? 'gif' : kind === 'image' ? 'jpg' : 'mp4');
    return `${title}.${ext}`;
  }

  // Streams are fetched and saved by this page itself: no extra tab, and it works in private windows.
  // The page's own request is tried first; sites that block it are fetched by the extension instead.
  async function get(url, range) {
    for (let attempt = 1; ; attempt++) {
      try {
        try {
          const res = await fetch(url, { headers: range ? { Range: range } : {}, signal: AbortSignal.timeout(60000) });
          if (res.ok) return { url: res.url, blob: await res.blob() };
        } catch { /* blocked by the site; use the extension below */ }
        const res = await chrome.runtime.sendMessage({ type: 'fetch', url, range, referer: location.href });
        if (res?.error || !res) throw new Error(res?.error || 'No answer from the extension.');
        const bytes = Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0));
        return { url: res.url, blob: new Blob([bytes]) };
      } catch (e) {
        if (attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, attempt * 1000));
      }
    }
  }

  const getPlaylist = async (url) => {
    const res = await get(url);
    return parsePlaylist(await res.blob.text(), res.url);
  };

  function save(parts, name) {
    const link = document.createElement('a');
    const type = { jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', png: 'image/png', avif: 'image/avif', ts: 'video/mp2t' }[name.split('.').pop()] || 'video/mp4';
    link.href = URL.createObjectURL(new Blob(parts, { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // Where a finished video goes. The downloader streams it into the browser's own download list, so it
  // shows there (with its size growing) like any other download, from the first piece on. The collector
  // keeps it in memory for the meme editor.
  async function ask(message) {
    const res = await chrome.runtime.sendMessage(message);
    if (!res?.ok) throw new Error(res?.error || 'No answer from the extension.');
    return res.value;
  }

  const toBase64 = (data) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([data]));
  });

  function downloader() {
    let id = null;
    let keepAlive = null;
    return {
      async start(name) {
        const sink = await ask({ type: 'sink-open', name });
        id = sink.id;
        const link = document.createElement('a');
        link.href = sink.url;
        link.download = name;
        link.click();
        keepAlive = setInterval(() => chrome.runtime.sendMessage({ type: 'sink-ping' }).catch(() => {}), 10000);
      },
      write: async (data) => { await ask({ type: 'sink-write', id, data: await toBase64(data) }); },
      async finish() {
        clearInterval(keepAlive);
        await ask({ type: 'sink-close', id });
        return {};
      },
      async abort(error) {
        clearInterval(keepAlive);
        if (id) await ask({ type: 'sink-close', id, error }).catch(() => {});
      },
    };
  }

  function collector() {
    const chunks = [];
    return {
      start() {},
      write: async (data) => { chunks.push(data); },
      finish: async () => ({ blob: new Blob(chunks) }),
      abort() {},
    };
  }

  // Fetches the pieces of a stream (a few at a time, a little ahead of the writer) and writes them out in
  // order. A stream of .ts pieces is converted to MP4 on the way (no re-encoding), because browsers cannot
  // play .ts and most players handle it badly.
  async function saveStream(playlist, name, progress, out) {
    if (playlist.encrypted) throw new Error('This stream is encrypted and cannot be downloaded.');
    const { segments } = playlist;
    if (!segments.length) throw new Error('The stream is empty.');
    const count = segments.length;
    const isTs = !segments.some((s) => s.init || /\.(m4s|mp4)(\?|$)/i.test(s.url));
    const base = name.replace(/\.\w+$/, '');

    const pieces = new Array(count);
    let next = 0;
    let used = 0;
    let stop = false;
    const worker = async () => {
      while (!stop && next < count) {
        if (next >= used + 12) { await new Promise((r) => setTimeout(r, 50)); continue; }
        const i = next++;
        pieces[i] = get(segments[i].url, segments[i].range).then((res) => res.blob);
        await pieces[i].catch(() => {}); // the failure is raised when the writer reaches this piece
      }
    };
    const workers = Array.from({ length: 6 }, worker);

    let started = false;
    let finalName = `${base}.mp4`;
    const kept = []; // pieces read before any output exists, in case the conversion fails
    const take = async (i) => {
      const blob = await pieces[i];
      pieces[i] = null;
      used = i + 1;
      if (!started) kept.push(blob);
      progress((i + 1) / count);
      return blob;
    };
    const put = async (data, fileName) => {
      if (!started) {
        finalName = fileName;
        await out.start(fileName);
        started = true;
        kept.length = 0;
      }
      await out.write(data);
    };

    let note;
    try {
      if (!isTs) {
        for (let i = 0; i < count; i++) await put(await take(i), `${base}.mp4`);
      } else {
        try {
          await tsToMp4(count, take, segments.map((s) => s.duration), (bytes) => put(bytes, `${base}.mp4`));
        } catch (e) {
          if (started) throw e;
          // Unusual contents (other codecs, say): keep what was downloaded rather than lose it.
          note = 'It could not be converted to MP4.';
          const raw = kept.slice();
          for (const piece of raw) await put(piece, `${base}.ts`);
          for (let i = raw.length; i < count; i++) await put(await take(i), `${base}.ts`);
        }
      }
      const result = await out.finish();
      return { ...result, name: finalName, seconds: playlist.seconds, note };
    } catch (e) {
      await out.abort(e.message);
      throw e;
    } finally {
      stop = true;
      await Promise.allSettled(workers);
    }
  }

  // First video timestamp (90 kHz ticks) in a .ts piece, or null.
  function startTime(bytes) {
    for (let at = 0; at + 188 <= bytes.length; at += 188) {
      if (bytes[at] !== 0x47 || !(bytes[at + 1] & 0x40)) continue; // not the start of a picture or sound frame
      let p = at + 4;
      if (bytes[at + 3] & 0x20) p += 1 + bytes[at + 4]; // skip the adaptation field
      if (bytes[p] || bytes[p + 1] || bytes[p + 2] !== 1 || (bytes[p + 3] & 0xf0) !== 0xe0 || !(bytes[p + 7] & 0x80)) continue;
      const b = bytes.subarray(p + 9, p + 14);
      return ((b[0] >> 1) & 7) * 2 ** 30 + (b[1] << 22) + ((b[2] >> 1) << 15) + (b[3] << 7) + (b[4] >> 1);
    }
    return null;
  }

  // Joins .ts pieces into one MP4. Where the stream's own clock jumps (joined clips, ads, pieces that
  // each start at zero) the timeline is rebuilt from the playlist's lengths, so the result has the
  // right duration and the sound stays in step.
  async function tsToMp4(count, take, durations, emit) {
    const pending = [];
    let sentHeader = false;
    let sentVideo = false;
    let transmuxer = null;
    let previous = null;
    let elapsed = 0;
    const start = (at) => {
      const t = new muxjs.mp4.Transmuxer({ baseMediaDecodeTime: Math.round(at * 90000) });
      t.on('data', (segment) => {
        if (!sentHeader) { pending.push(new Uint8Array(segment.initSegment)); sentHeader = true; }
        pending.push(new Uint8Array(segment.data));
        sentVideo = true;
      });
      return t;
    };
    for (let i = 0; i < count; i++) {
      const bytes = new Uint8Array(await (await take(i)).arrayBuffer());
      const time = startTime(bytes);
      const wrap = 2 ** 33;
      const off = previous && time !== null
        ? ((time - previous.time - previous.length * 90000) % wrap + wrap * 1.5) % wrap - wrap / 2
        : 0;
      if (!transmuxer || Math.abs(off) > 45000) transmuxer = start(elapsed); // a jump of more than half a second
      transmuxer.push(bytes);
      transmuxer.flush();
      if (time !== null) previous = { time, length: durations[i] || 0 };
      elapsed += durations[i] || 0;
      while (pending.length) await emit(pending.shift());
    }
    if (!sentVideo) throw new Error('No video found inside.');
  }

  // Videos are saved as they are (MP4 whenever the site serves one, or the stream is converted to MP4).
  function finished(video) {
    const type = video.name.split('.').pop().toUpperCase();
    return video.note ? `Saved as ${type}. ${video.note}` : `Done. The ${type} is in your browser's downloads.`;
  }

  // Joining a separate picture and sound happens in memory, so this is the biggest it is tried on.
  const JOIN_MAX_BYTES = 1.5e9;

  // Only the pieces that make up the first seconds of a stream (the start piece is always kept).
  function limitSegments(list, limit) {
    if (limit === Infinity) return list;
    const out = [];
    let time = 0;
    for (const s of list) {
      if (time >= limit) break;
      out.push(s);
      if (!s.init) time += s.duration || 0;
    }
    return out;
  }

  // A range of a file. A server that ignores ranges sends the whole file, returned as `whole`.
  async function bytesAt(url, start, end) {
    const { blob } = await get(url, `bytes=${start}-${end}`);
    const all = new Uint8Array(await blob.arrayBuffer());
    return all.length > end - start + 1 ? { bytes: all.subarray(start, end + 1), whole: all } : { bytes: all };
  }

  // The first seconds of an MP4 file, as { bytes, note }. A file whose index is at its start needs only
  // its beginning, so only that is fetched; the file's top-level boxes are read to find out.
  async function fetchHead(url, seconds) {
    const whole = async () => cutMp4(new Uint8Array(await (await get(url)).blob.arrayBuffer()), seconds);
    let at = 0;
    let ftyp = null;
    let moov = null;
    let mdat = null;
    for (let i = 0; i < 40 && !moov; i++) {
      const got = await bytesAt(url, at, at + 15).catch(() => null);
      if (!got) break;
      if (got.whole) return cutMp4(got.whole, seconds);
      const h = got.bytes;
      if (h.length < 8) break;
      const view = new DataView(h.buffer, h.byteOffset, h.length);
      const type = String.fromCharCode(...h.subarray(4, 8));
      const big = view.getUint32(0) === 1 && h.length >= 16;
      const size = big ? view.getUint32(8) * 2 ** 32 + view.getUint32(12) : view.getUint32(0);
      if (!size) break;
      if (type === 'ftyp' || type === 'moov') {
        const part = await bytesAt(url, at, at + size - 1);
        if (part.whole) return cutMp4(part.whole, seconds);
        if (type === 'ftyp') ftyp = part.bytes; else moov = part.bytes;
      } else if (type === 'mdat') mdat = { start: at, head: big ? 16 : 8 };
      at += size;
    }
    if (!moov) return whole();

    const { parse } = mp4Boxes;
    const info = parse(moov);
    if (info.mvex) {
      // Fragmented: read from the start until the pieces reach the time.
      for (let size = 2 << 20; size <= 1 << 30; size *= 2) {
        const got = await bytesAt(url, 0, size - 1);
        const bytes = got.whole || got.bytes;
        if (got.whole || bytes.length < size || reaches(bytes, seconds)) return cutMp4(bytes, seconds);
      }
      return whole();
    }
    if (!mdat) return whole();
    const plan = cutPlan(moov, info.moov, seconds);
    if (plan.whole) return whole();
    const payloadStart = mdat.start + mdat.head;
    const data = await bytesAt(url, payloadStart, plan.end - 1);
    if (data.whole) return cutMp4(data.whole, seconds);
    return { bytes: cutBuild(moov, info.moov, plan, ftyp, payloadStart, data.bytes) };
  }

  // Every piece of one track, in order, as one block of bytes (several at a time).
  async function fetchTrack(segments, progress, limit = Infinity) {
    if (limit !== Infinity && segments.length === 1 && !segments[0].range) {
      const cut = await fetchHead(segments[0].url, limit);
      progress(1);
      return cut.bytes;
    }
    segments = limitSegments(segments, limit);
    const parts = new Array(segments.length);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < segments.length) {
        const i = next++;
        parts[i] = (await get(segments[i].url, segments[i].range)).blob;
        progress(++done / segments.length);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }

  // Writes finished bytes to the output (a few MB at a time) and closes it.
  async function writeBytes(out, name, bytes, progress, note) {
    try {
      await out.start(name);
      for (let at = 0; at < bytes.length; at += 4 << 20) {
        await out.write(bytes.subarray(at, at + (4 << 20)));
        progress(Math.min(at / bytes.length, 1));
      }
      return { ...(await out.finish()), name, note };
    } catch (e) {
      await out.abort(e.message);
      throw e;
    }
  }

  // Video and sound arrive as two separate tracks: fetch both and join them into one MP4.
  async function joinTracks(name, out, progress, getVideo, getSound) {
    const video = await getVideo((p) => progress(p * 0.45));
    let sound = null;
    if (!hasSound(video)) sound = await getSound((p) => progress(0.45 + p * 0.45));
    const joined = mergeTracks(video, sound);
    return writeBytes(out, name, joined.bytes, (p) => progress(0.9 + p * 0.1), joined.note);
  }

  async function saveDash(url, name, progress, maxSeconds, out, limit = Infinity) {
    const res = await get(url);
    const mpd = parseMpd(await res.blob.text(), res.url);
    if (mpd.seconds > maxSeconds) throw new Error('This video is too long to edit (over 5 minutes).');
    const bytes = (mpd.video.bandwidth + (mpd.sound?.bandwidth || 0)) * Math.min(mpd.seconds, limit) / 8;
    if (bytes > JOIN_MAX_BYTES) throw new Error('This video is too large to download from this kind of stream.');
    const base = name.replace(/\.\w+$/, '');
    if (!mpd.sound) {
      const note = mpd.soundSkipped ? 'Its sound is in a format that cannot be joined, so the video has no sound.' : undefined;
      return writeBytes(out, `${base}.mp4`, await fetchTrack(mpd.video.segments, (p) => progress(p * 0.9), limit), (p) => progress(0.9 + p * 0.1), note);
    }
    return joinTracks(`${base}.mp4`, out, progress,
      (p) => fetchTrack(mpd.video.segments, p, limit), (p) => fetchTrack(mpd.sound.segments, p, limit));
  }

  // Gets the video at its best quality, with its sound when that is kept as a separate track.
  async function fetchVideo(url, kind, name, progress, maxSeconds = Infinity, out = collector(), audio, limit = Infinity) {
    if (kind === 'file') return { video: { blob: (await get(url)).blob, name } };
    if (kind === 'split') {
      // Two files (Instagram, Facebook, Reddit...): the video, and its sound unless the video already has it.
      const notes = [];
      const file = async (address, p) => {
        if (limit === Infinity) { const r = await get(address); p(1); return new Uint8Array(await r.blob.arrayBuffer()); }
        const cut = await fetchHead(address, limit);
        if (cut.note) notes.push(cut.note);
        p(1);
        return cut.bytes;
      };
      const video = await joinTracks(name, out, progress, (p) => file(url, p), async (p) => (audio ? file(audio, p).catch(() => null) : null));
      return { video: { ...video, note: [...notes, video.note].filter(Boolean).join(' ') || undefined } };
    }
    if (kind === 'dash') return { video: await saveDash(url, name, progress, maxSeconds, out, limit) };

    let playlist = await getPlaylist(url);
    let sound = null;
    let bandwidth = 0;
    if (playlist.variants.length) {
      const best = playlist.variants[0];
      const group = playlist.audio.filter((a) => a.group === best.audioGroup);
      sound = best.audioGroup ? group.find((a) => a.isDefault) || group[0] || null : null;
      bandwidth = best.bandwidth;
      playlist = await getPlaylist(best.url);
    }
    if (playlist.seconds > maxSeconds) throw new Error('This video is too long to edit (over 5 minutes).');
    playlist = { ...playlist, segments: limitSegments(playlist.segments, limit), seconds: Math.min(playlist.seconds, limit) };
    if (!sound) return { video: await saveStream(playlist, name, progress, out) };

    // The sound is a separate stream: join the two, unless that would be too big to hold in memory.
    if (bandwidth * playlist.seconds / 8 > JOIN_MAX_BYTES) {
      const saved = await saveStream(playlist, name, progress, out);
      return { video: { ...saved, note: 'Its sound is a separate stream that is too big to join, so the video has no sound.' } };
    }
    const soundList = await getPlaylist(sound.url);
    soundList.segments = limitSegments(soundList.segments, limit);
    const base = name.replace(/\.\w+$/, '');
    const asMp4 = async (list, p) => {
      const part = await saveStream(list, name, p, collector());
      if (!part.name.endsWith('.mp4')) throw Object.assign(new Error('format'), { unjoinable: true });
      return new Uint8Array(await part.blob.arrayBuffer());
    };
    try {
      return { video: await joinTracks(`${base}.mp4`, out, progress, (p) => asMp4(playlist, p), (p) => asMp4(soundList, p)) };
    } catch (e) {
      if (!e.unjoinable) throw e;
      // Unusual formats: keep the video alone rather than fail.
      const saved = await saveStream(playlist, name, progress, out);
      return { video: { ...saved, note: 'Its sound could not be joined, so the video has no sound.' } };
    }
  }

  const busy = new Set();
  async function withVideo(url, kind, name, btn, then, maxSeconds, out, audio, limit) {
    if (busy.has(url)) return toast('Already working on this one.');
    busy.add(url);
    const icon = btn?.innerHTML;
    const progress = (part) => { if (btn) btn.textContent = `${Math.round(part * 100)}%`; };
    try {
      progress(0);
      toast('Loading the video. Stay on this page.');
      await then(await fetchVideo(url, kind, name, progress, maxSeconds, out, audio, limit), progress);
    } catch (e) {
      toast(`Failed. ${e.message}`);
    } finally {
      busy.delete(url);
      if (btn) btn.innerHTML = icon;
    }
  }

  let editor = null;
  function closeEditor() {
    editor?.destroy();
    editor = null;
    root.querySelector('.modal')?.remove();
    buttons.forEach((group) => { group.hidden = false; });
    reposition();
  }

  function openEditor(blob, name) {
    closeEditor();
    root.querySelector('.toast')?.remove();
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Meme editor');
    const box = document.createElement('div');
    box.className = 'box';
    modal.append(box);
    // Typing and scrolling in the editor must not trigger the site's own shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress', 'wheel', 'click', 'pointerdown', 'mousedown', 'touchstart']) {
      modal.addEventListener(type, (e) => {
        if (type === 'keydown' && e.key === 'Escape') closeEditor();
        e.stopPropagation();
      });
    }
    buttons.forEach((group) => { group.hidden = true; });
    root.append(modal);
    if (!host.isConnected) document.documentElement.append(host);
    editor = createMemeEditor(box, blob, { name: `${name.replace(/\.\w+$/, '')} meme`, onClose: closeEditor, onSave: closeEditor });
  }

  const edit = async (url, kind, btn, id, audio) => {
    const name = fileName(url, kind, id);
    if (kind !== 'image' && kind !== 'gif') {
      return withVideo(url, kind, name, btn, ({ video }) => {
        if (video.name.endsWith('.ts')) throw new Error('This video cannot be opened for editing.');
        openEditor(video.blob, video.name);
      }, 300, undefined, audio);
    }
    try {
      openEditor((await get(url)).blob, name);
    } catch (e) {
      toast(`Could not open this picture. ${e.message}`);
    }
  };

  // The kind of animated picture in these bytes (GIF, WebP, PNG or AVIF), or null for a still one.
  async function animatedKind(blob) {
    const text = String.fromCharCode(...new Uint8Array(await blob.slice(0, 4096).arrayBuffer()));
    if (text.startsWith('GIF8')) return 'gif';
    if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP' && text.includes('ANIM')) return 'webp';
    if (text.startsWith('\x89PNG') && text.includes('acTL')) return 'png';
    if (text.slice(4, 12) === 'ftypavis') return 'avif';
    return null;
  }

  // Photos are saved as JPG. One that is already a JPG is kept byte for byte, and an animated picture
  // (a short clip shown as WebP, say) is kept as it is: a JPG would keep only its first frame.
  // Returns the animated kind when it kept one.
  async function saveAsJpg(url, name) {
    const { blob } = await get(url);
    const animated = await animatedKind(blob);
    if (animated) {
      save([blob], name.replace(/\.\w+$/, `.${animated}`));
      return animated;
    }
    const [first, second] = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    let jpg = blob;
    if (first !== 0xff || second !== 0xd8) {
      const picture = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(picture.width, picture.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; // JPG has no transparency
      ctx.fillRect(0, 0, picture.width, picture.height);
      ctx.drawImage(picture, 0, 0);
      jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
    }
    save([jpg], name.replace(/\.\w+$/, '.jpg'));
    return null;
  }

  // The clip option keeps only the first CLIP_SECONDS of a video.
  const CLIP_SECONDS = 7;

  async function download(url, kind, btn, id, audio, limit = Infinity) {
    let name = fileName(url, kind, id);
    if (limit !== Infinity) {
      if (/\.(webm|mkv|ogv)$/i.test(name)) return toast('Only MP4 videos can be cut to a short clip.');
      name = `${name.replace(/\.\w+$/, '')} first ${limit}s.mp4`;
      if (kind === 'file') kind = 'split';
    }
    if (kind === 'file') {
      // A plain video file: the browser downloads it itself and shows it in its downloads list.
      const res = await chrome.runtime.sendMessage({ type: 'download', url, name });
      return toast(res?.ok ? 'Download started. Watch it in your browser downloads.' : `Download failed: ${res?.error}`);
    }
    if (kind !== 'gif' && kind !== 'image') {
      return withVideo(url, kind, name, btn, ({ video }) => {
        toast(finished(video));
      }, Infinity, downloader(), audio, limit);
    }
    if (kind === 'image') {
      try {
        const kept = await saveAsJpg(url, name);
        return toast(kept ? `Saved as an animated ${kept.toUpperCase()}, as it is.` : 'Saved to your Downloads folder.');
      } catch {
        // Unreadable here (an SVG, say): fall through and save the file as it is.
      }
    }
    if (url.startsWith('blob:')) return save([(await get(url)).blob], name);
    const res = await chrome.runtime.sendMessage({ type: 'download', url, name });
    toast(res?.ok ? 'Download started' : `Download failed: ${res?.error}`);
  }

  // A site refused the browser's plain download, so fetch the file from inside the page.
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type !== 'refetch') return;
    toast('Downloading. Stay on this page.');
    get(msg.url).then((res) => save([res.blob], msg.name), (e) => toast(`Download failed. ${e.message}`));
  });

  // The video a thumbnail or poster picture stands for: the one video in the same card, if there is one.
  function videoBehind(img) {
    const r = img.getBoundingClientRect();
    let node = img.parentElement;
    for (let i = 0; node && node !== document.body && i < 5; node = node.parentElement, i++) {
      const videos = node.querySelectorAll('video');
      if (videos.length > 1) return null;
      if (videos.length === 1) {
        const v = videos[0].getBoundingClientRect();
        const wide = Math.min(v.right, r.right) - Math.max(v.left, r.left);
        const high = Math.min(v.bottom, r.bottom) - Math.max(v.top, r.top);
        const hidden = v.width === 0 || v.height === 0;
        return hidden || (wide > r.width * 0.5 && high > r.height * 0.5) ? videos[0] : null;
      }
    }
    return null;
  }

  // Streaming players hide the address behind blob:, so use what the page actually loaded.
  // Returns false when nothing usable was loaded yet.
  async function useLoaded(el, btn, action, id) {
    const all = await chrome.runtime.sendMessage({ type: 'media' });
    if (!all?.length) return false;

    // Sound that sites keep in a separate file is not a video of its own: it is joined to the video below.
    const sounds = all.filter((m) => m.track === 'audio' && m.kind === 'file');
    let found = all.filter((m) => m.track !== 'audio');
    if (!found.length) found = all;
    if (found.length > 1) found = matching(el, found);

    // Several candidates: no choice is offered. Take the newest stream, else the biggest plain video file.
    const streams = found.filter((m) => m.kind === 'hls' || m.kind === 'dash');
    if (streams.length) { action(streams[0].url, streams[0].kind, btn, id); return true; }
    const files = found.filter((m) => m.kind === 'file');
    const best = files.find((m) => m.piece) || files.filter((m) => m.size).reduce((a, b) => (b.size > a.size ? b : a), files[0]);
    if (!best) return false;
    // A video kept apart from its sound (or loaded in pieces) is fetched whole and joined to the sound.
    // Very big files are left to the browser's own download instead.
    if ((best.piece || sounds.length) && !(best.size > 300e6)) action(best.url, 'split', btn, id, sounds[0]?.url);
    else action(best.url, best.kind, btn, id);
    return true;
  }

  const NOTHING_YET = 'No video address found yet. Play the video for a few seconds, then click again.';

  async function onClick(el, btn, action) {
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) return toast('YouTube is not supported.');
    if (isRedgifs) {
      const id = el.dataset.feedItemId;
      const stream = `https://api.redgifs.com/v2/gifs/${encodeURIComponent(id)}/hd.m3u8`;
      const check = await fetch(stream).catch(() => null);
      if (!check || check.ok) return action(stream, 'hls', btn, id);
      // No stream at that address: use the video the page loaded itself. Only a post with no video at
      // all (a photo post) is saved as its picture.
      if (await useLoaded(el, btn, action, id)) return;
      const img = el.querySelector('img');
      if (img && !el.querySelector('video')) return action(imageSource(img), 'image', btn, id);
      return toast(NOTHING_YET);
    }
    if (el.mediaKeys) return toast('This video is DRM protected and cannot be downloaded.');

    if (el.tagName === 'IMG') {
      // A thumbnail lying over a video stands for that video: take the video, not the picture.
      const video = !isGif(el) && videoBehind(el);
      if (video && (video.currentSrc || video.src || (await chrome.runtime.sendMessage({ type: 'media' }))?.length)) {
        return onClick(video, btn, action);
      }
      return action(imageSource(el), isGif(el) ? 'gif' : 'image', btn);
    }
    const src = el.currentSrc || el.src || el.querySelector('source')?.src || '';
    if (/^https?:/.test(src) && !/\.(m3u8|mpd)(\?|$)/i.test(src)) return action(src, 'file', btn);
    if (/\.m3u8(\?|$)/i.test(src)) return action(src, 'hls', btn);
    if (/\.mpd(\?|$)/i.test(src)) return action(src, 'dash', btn);
    if (!await useLoaded(el, btn, action)) toast(NOTHING_YET);
  }

  addEventListener('scroll', reposition, { capture: true, passive: true });
  addEventListener('resize', reposition, { passive: true });

  // The background script switches the buttons on and off when the toolbar icon is clicked.
  let timer = null;
  function set(on) {
    clearInterval(timer);
    timer = null;
    if (on) {
      scan();
      timer = setInterval(scan, 800);
      return;
    }
    closeEditor();
    buttons.forEach((group) => group.remove());
    buttons.clear();
    host.remove();
  }
  window.vdownload = { set, active: () => timer !== null };
  set(true);
})();
