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
    .menu, .toast { position: fixed; z-index: 2147483647; background: #111; color: #fff; border-radius: 8px;
      font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 4px 16px #0008; }
    .menu { width: 300px; max-height: 260px; overflow: auto; padding: 4px; }
    .menu button { display: block; width: 100%; text-align: left; background: none;
      padding: 8px; border-radius: 4px; font-weight: 400; word-break: break-all; }
    .menu button:hover, .menu button:focus-visible { background: #0ea5e9; }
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
      };
      add('Download', ICON, download);
      add('Edit', PENCIL, edit);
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
    const type = /\.jpg$/.test(name) ? 'image/jpeg' : /\.gif$/.test(name) ? 'image/gif' : /\.ts$/.test(name) ? 'video/mp2t' : 'video/mp4';
    link.href = URL.createObjectURL(new Blob(parts, { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  async function saveStream(playlist, name, progress) {
    if (playlist.encrypted) throw new Error('This stream is encrypted and cannot be downloaded.');
    const { segments } = playlist;
    if (!segments.length) throw new Error('The stream is empty.');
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
    const ext = segments.some((s) => s.init || /\.(m4s|mp4)(\?|$)/i.test(s.url)) ? 'mp4' : 'ts';
    return { blob: new Blob(parts), name: name.replace(/\.\w+$/, `.${ext}`) };
  }

  // Every video is saved as a GIF. One that cannot be read is saved as it came.
  async function saveAsGif(video, progress) {
    toast('Making the GIF. Stay on this page.');
    try {
      const blob = await videoToGif(video.blob, {}, progress);
      save([blob], video.name.replace(/\.\w+$/, '.gif'));
      return 'GIF saved to your Downloads folder.';
    } catch (e) {
      save([video.blob], video.name);
      return `Could not make a GIF, so the video was saved instead. ${e.message}`;
    }
  }

  // Gets the video at its best quality. Sound kept in a separate track is skipped: GIF has none.
  async function fetchVideo(url, kind, name, progress) {
    if (kind === 'file') return { video: { blob: (await get(url)).blob, name } };
    let playlist = await getPlaylist(url);
    if (playlist.variants.length) {
      const best = playlist.variants[0];
      playlist = await getPlaylist(best.url);
    }
    return { video: await saveStream(playlist, name, progress) };
  }

  const busy = new Set();
  async function withVideo(url, kind, name, btn, then) {
    if (busy.has(url)) return toast('Already working on this one.');
    busy.add(url);
    const icon = btn?.innerHTML;
    const progress = (part) => { if (btn) btn.textContent = `${Math.round(part * 100)}%`; };
    try {
      progress(0);
      toast('Loading the video. Stay on this page.');
      await then(await fetchVideo(url, kind, name, progress), progress);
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

  const edit = async (url, kind, btn, id) => {
    const name = fileName(url, kind, id);
    if (kind !== 'image' && kind !== 'gif') {
      return withVideo(url, kind, name, btn, ({ video }) => openEditor(video.blob, video.name));
    }
    try {
      openEditor((await get(url)).blob, name);
    } catch (e) {
      toast(`Could not open this picture. ${e.message}`);
    }
  };

  // Photos are always saved as JPG. One that is already a JPG is kept byte for byte.
  async function saveAsJpg(url, name) {
    const { blob } = await get(url);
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
  }

  async function download(url, kind, btn, id) {
    const name = fileName(url, kind, id);
    if (kind !== 'gif' && kind !== 'image') {
      return withVideo(url, kind, name, btn, async ({ video }, progress) => {
        toast(await saveAsGif(video, progress));
      });
    }
    if (kind === 'image') {
      try {
        await saveAsJpg(url, name);
        return toast('Saved to your Downloads folder.');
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

  async function onClick(el, btn, action) {
    root.querySelector('.menu')?.remove();
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) return toast('YouTube is not supported.');
    if (isRedgifs) {
      const id = el.dataset.feedItemId;
      const stream = `https://api.redgifs.com/v2/gifs/${encodeURIComponent(id)}/hd.m3u8`;
      // Photo posts have no stream; save the picture itself.
      const check = await fetch(stream).catch(() => null);
      const img = el.querySelector('img');
      if (check && !check.ok && img) return action(imageSource(img), 'image', btn, id);
      return action(stream, 'hls', btn, id);
    }
    if (el.mediaKeys) return toast('This video is DRM protected and cannot be downloaded.');

    if (el.tagName === 'IMG') return action(imageSource(el), isGif(el) ? 'gif' : 'image', btn);
    const src = el.currentSrc || el.src || el.querySelector('source')?.src || '';
    if (/^https?:/.test(src) && !/\.(m3u8|mpd)(\?|$)/i.test(src)) return action(src, 'file', btn);
    if (/\.m3u8(\?|$)/i.test(src)) return action(src, 'hls', btn);

    // Streaming players hide the address behind blob:, so offer what the page actually loaded.
    let found = await chrome.runtime.sendMessage({ type: 'media' });
    if (found?.length > 1) found = matching(el, found);
    if (!found?.length) return toast('No video address found yet. Play the video for a few seconds, then click again.');
    if (found.length === 1) return action(found[0].url, found[0].kind, btn);
    showMenu(found, btn, action);
  }

  function showMenu(found, btn, action) {
    const menu = document.createElement('div');
    menu.className = 'menu';
    for (const m of found) {
      const item = document.createElement('button');
      const name = new URL(m.url).pathname.split('/').pop() || new URL(m.url).hostname;
      const size = m.kind === 'hls' ? 'stream' : m.size ? `${(m.size / 1048576).toFixed(1)} MB` : 'video';
      item.textContent = `${size} · ${name.slice(-60)}`;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.remove();
        action(m.url, m.kind, btn);
      });
      menu.append(item);
    }
    const r = btn.getBoundingClientRect();
    menu.style.top = `${Math.min(r.bottom + 4, Math.max(innerHeight - 270, 0))}px`;
    menu.style.left = `${Math.max(r.right - 308, 4)}px`;
    root.append(menu);
  }

  addEventListener('click', (e) => {
    if (e.target !== host) root.querySelector('.menu')?.remove();
  }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') root.querySelector('.menu')?.remove(); }, true);
  addEventListener('scroll', reposition, { capture: true, passive: true });
  addEventListener('resize', reposition, { passive: true });

  scan();
  setInterval(scan, 800);
})();
