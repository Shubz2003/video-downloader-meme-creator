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
  if (SEGMENT.test(url) || /mp2t|iso\.segment/i.test(type)) return null;
  if (/^video\//i.test(type) || /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|$)/i.test(url)) return 'file';
  if (/^image\/gif/i.test(type)) return 'gif';
  return null;
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 300 || BLOCKED.test(new URL(d.url).hostname)) return;
    const header = (name) => d.responseHeaders.find((h) => h.name.toLowerCase() === name)?.value || '';
    const kind = classify(d.url, header('content-type'));
    if (!kind || kind === 'gif') return;
    const size = Number(header('content-range').split('/')[1]) || Number(header('content-length')) || 0;
    if (kind === 'file' && size && size < 100 * 1024) return; // tiny chunk or placeholder

    locked(async () => {
      const key = tabKey(d.tabId);
      const list = ((await read(key)) || []).filter((m) => m.url !== d.url);
      list.unshift({ url: d.url, kind, size, frameId: d.frameId });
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

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'media') {
    queue.then(async () => {
      const list = (await read(tabKey(sender.tab.id))) || [];
      const own = list.filter((m) => m.frameId === sender.frameId);
      const found = own.length ? own : list;
      // Streams first: on streaming sites the loose video files are usually ads or previews.
      reply(found.sort((a, b) => (b.kind === 'hls') - (a.kind === 'hls')));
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
