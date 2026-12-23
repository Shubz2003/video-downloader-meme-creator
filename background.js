// Remembers the media files each tab loads, and runs the downloads.
const MAX_PER_TAB = 30;
const SEGMENT = /\.(ts|m4s|aac|vtt)(\?|$)/i;
const BLOCKED = /(^|\.)(youtube\.com|googlevideo\.com|youtube-nocookie\.com)$/i;

// storage.session survives service worker restarts. Writes are queued so they don't overwrite each other.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.then(fn).catch(console.error));
const tabKey = (tabId) => `tab${tabId}`;
const read = async (key) => (await chrome.storage.session.get(key))[key];

function classify(url, type) {
  if (/mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(url)) return 'hls';
  if (/dash\+xml/i.test(type) || /\.mpd(\?|$)/i.test(url)) return 'dash';
  if (SEGMENT.test(url) || /mp2t|iso\.segment/i.test(type)) return null;
  if (/^(video|audio)\/(mp4|x-m4a|m4a)/i.test(type) || /\.(m4a)(\?|$)/i.test(url)) return 'file';
  if (/^video\//i.test(type) || /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|$)/i.test(url)) return 'file';
  if (/^image\/gif/i.test(type)) return 'gif';
  return null;
}

// Many sites play a video by asking for it in byte ranges written into the address (Instagram and Facebook:
// bytestart and byteend). One such address is a loose piece with no header, which cannot play. Without those
// parameters the same address gives the whole file. Sites also keep a video's sound in a separate file;
// this tells which is which, from the content type, the address, or Instagram's "efg" tag.
function describe(address, type) {
  const u = new URL(address);
  let piece = u.searchParams.has('bytestart') || u.searchParams.has('byteend');
  u.searchParams.delete('bytestart');
  u.searchParams.delete('byteend');
  if (/^\d+-\d*$/.test(u.searchParams.get('range') || '')) { u.searchParams.delete('range'); piece = true; }

  let track = null;
  try {
    const tag = JSON.parse(atob((u.searchParams.get('efg') || '').replace(/-/g, '+').replace(/_/g, '/'))).vencode_tag || '';
    track = /audio/i.test(tag) ? 'audio' : 'video';
  } catch { /* no tag */ }
  if (!track && /^audio\//i.test(type)) track = 'audio';
  if (!track && /(^|[/_.\-=&?])audio([/_.\-&=%]|$)/i.test(decodeURIComponent(u.pathname) + u.search)) track = 'audio';
  return { url: piece ? u.href : address, piece, track };
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 300 || BLOCKED.test(new URL(d.url).hostname)) return;
    const header = (name) => d.responseHeaders.find((h) => h.name.toLowerCase() === name)?.value || '';
    const kind = classify(d.url, header('content-type'));
    if (!kind || kind === 'gif') return;
    const { url, piece, track } = describe(d.url, header('content-type'));
    const size = Number(header('content-range').split('/')[1]) || Number(header('content-length')) || 0;
    if (kind === 'file' && size && size < 100 * 1024 && !piece && track !== 'audio') return; // tiny chunk or placeholder

    locked(async () => {
      const key = tabKey(d.tabId);
      const list = ((await read(key)) || []).filter((m) => m.url !== url);
      list.unshift({ url, kind, size, frameId: d.frameId, piece, track });
      await chrome.storage.session.set({ [key]: list.slice(0, MAX_PER_TAB) });
    });
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'object', 'other'] },
  ['responseHeaders']
);

// Forget a tab's media when it goes to a new page or closes.
chrome.webRequest.onBeforeRequest.addListener(
  (d) => { if (d.tabId >= 0) locked(() => chrome.storage.session.remove(tabKey(d.tabId))); },
  { urls: ['<all_urls>'], types: ['main_frame'] }
);
chrome.tabs.onRemoved.addListener((tabId) => locked(() => chrome.storage.session.remove(tabKey(tabId))));

async function startDownload({ url, name }, sender) {
  if (!/^(https?|data):/i.test(url)) throw new Error('Unsupported address');
  const id = await chrome.downloads.download({ url, filename: name, conflictAction: 'uniquify' });
  if (url.startsWith('http')) {
    await chrome.storage.session.set({ [`dl${id}`]: { url, name, tabId: sender.tab.id, frameId: sender.frameId } });
  }
}

// Some sites refuse requests without their own Referer. Ask the page to fetch the file itself.
chrome.downloads.onChanged.addListener(async (delta) => {
  const key = `dl${delta.id}`;
  const job = await read(key);
  if (!job) return;
  if (/^SERVER_(FORBIDDEN|UNAUTHORIZED|BAD_CONTENT|FAILED)$/.test(delta.error?.current || '')) {
    chrome.tabs.sendMessage(job.tabId, { type: 'refetch', url: job.url, name: job.name }, { frameId: job.frameId });
  }
  if (delta.state && delta.state.current !== 'in_progress') chrome.storage.session.remove(key);
});

// Fetches for a page that the site's cross-origin rules block, sending that page as the Referer.
async function fetchForPage({ url, range, referer }) {
  if (!/^https?:/i.test(url)) throw new Error('Unsupported address');
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      condition: {
        initiatorDomains: [chrome.runtime.id], tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ['xmlhttprequest'],
      },
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'referer', operation: 'set', value: referer },
          { header: 'origin', operation: 'set', value: new URL(referer).origin },
        ],
      },
    }],
  });
  const res = await fetch(url, { credentials: 'include', headers: range ? { Range: range } : {} });
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { url: res.url, data: btoa(binary) };
}

// Videos built from many pieces (streams) are handed to the browser's own download list as they arrive:
// the page sends each piece here, and the browser downloads a stream served by this service worker.
const sinks = new Map();

self.addEventListener('fetch', (event) => {
  const id = new URL(event.request.url).pathname.match(/^\/stream\/([\w-]+)$/)?.[1];
  if (!id) return;
  const sink = sinks.get(id);
  event.respondWith(sink
    ? new Response(sink.readable, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(sink.name)}`,
      },
    })
    : new Response('Not found', { status: 404 }));
});

async function openSink({ name }) {
  const id = crypto.randomUUID();
  const sink = { name };
  sink.readable = new ReadableStream({
    start(controller) { sink.controller = controller; },
    cancel() { sinks.delete(id); },
  });
  sinks.set(id, sink);
  return { id, url: chrome.runtime.getURL(`stream/${id}`) };
}

async function writeSink({ id, data }) {
  const sink = sinks.get(id);
  if (!sink) throw new Error('The download was cancelled.');
  sink.controller.enqueue(new Uint8Array(await (await fetch(`data:application/octet-stream;base64,${data}`)).arrayBuffer()));
}

function closeSink({ id, error }) {
  const sink = sinks.get(id);
  if (!sink) return;
  sinks.delete(id);
  try { error ? sink.controller.error(new Error(error)) : sink.controller.close(); } catch { /* already cancelled */ }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const sinkJobs = { 'sink-open': openSink, 'sink-write': writeSink, 'sink-close': closeSink, 'sink-ping': () => {} };
  if (sinkJobs[msg.type]) {
    Promise.resolve().then(() => sinkJobs[msg.type](msg)).then(
      (value) => reply({ ok: true, value }),
      (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'media') {
    queue.then(async () => {
      const list = (await read(tabKey(sender.tab.id))) || [];
      const own = list.filter((m) => m.frameId === sender.frameId);
      const found = own.length ? own : list;
      // Streams first: on streaming sites the loose video files are usually ads or previews.
      const stream = (m) => m.kind === 'hls' || m.kind === 'dash';
      reply(found.sort((a, b) => stream(b) - stream(a)));
    });
    return true;
  }
  if (msg.type === 'download') {
    startDownload(msg, sender).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'fetch') {
    fetchForPage(msg).then(reply, (e) => reply({ error: e.message }));
    return true;
  }
});

// Nothing is drawn on a page until the toolbar icon is clicked. Clicking again turns it off.
const SCRIPTS = ['hls.js', 'vendor/mux.min.js', 'merge.js', 'dash.js', 'meme-editor/gif.js', 'meme-editor/editor.js', 'content.js'];

async function toggle(tab) {
  const target = { tabId: tab.id, allFrames: true };
  const frames = await chrome.scripting.executeScript({ target, func: () => window.vdownload?.active() ?? null });
  const on = frames.find((f) => f.frameId === 0)?.result !== true;
  await chrome.scripting.executeScript({ target, func: (value) => window.vdownload?.set(value), args: [on] });
  const fresh = frames.filter((f) => f.result === null).map((f) => f.frameId);
  if (on && fresh.length) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: fresh }, files: SCRIPTS });
  }
  await chrome.action.setBadgeText({ tabId: tab.id, text: on ? 'ON' : '' });
  await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#facc15' });
}

// Browser pages such as brave://settings refuse scripts.
chrome.action.onClicked.addListener((tab) => toggle(tab).catch((e) => console.warn(e.message)));
