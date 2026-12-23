// Minimal HLS (.m3u8) playlist parser.
function parseAttrs(line) {
  const attrs = {};
  for (const [, key, quoted, plain] of line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) {
    attrs[key] = quoted ?? plain;
  }
  return attrs;
}

function parsePlaylist(text, baseUrl) {
  if (!text.trimStart().startsWith('#EXTM3U')) throw new Error('This is not a valid video stream.');
  const abs = (u) => new URL(u, baseUrl).href;
  const variants = [];
  const audio = [];
  const segments = [];
  let stream = null;
  let range = null;
  let nextOffset = 0;
  let encrypted = false;
  let ended = false;
  let seconds = 0;
  let length = 0;

  const toRange = (value) => {
    const [length, offset] = value.split('@').map(Number);
    const start = offset ?? nextOffset;
    nextOffset = start + length;
    return `bytes=${start}-${start + length - 1}`;
  };

  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) stream = parseAttrs(line.slice(18));
    else if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttrs(line.slice(13));
      if (a.TYPE === 'AUDIO' && a.URI) audio.push({ url: abs(a.URI), group: a['GROUP-ID'], isDefault: a.DEFAULT === 'YES' });
    } else if (line.startsWith('#EXT-X-KEY:')) {
      if (parseAttrs(line.slice(11)).METHOD !== 'NONE') encrypted = true;
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = parseAttrs(line.slice(11));
      segments.push({ url: abs(a.URI), range: a.BYTERANGE ? toRange(a.BYTERANGE) : null, init: true });
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) range = toRange(line.slice(17));
    else if (line.startsWith('#EXTINF:')) {
      length = parseFloat(line.slice(8)) || 0;
      seconds += length;
    }
    else if (line === '#EXT-X-ENDLIST') ended = true;
    else if (!line.startsWith('#')) {
      if (stream) {
        variants.push({
          url: abs(line),
          height: Number(stream.RESOLUTION?.split('x')[1]) || 0,
          bandwidth: Number(stream.BANDWIDTH) || 0,
          audioGroup: stream.AUDIO,
        });
        stream = null;
      } else {
        segments.push({ url: abs(line), range, duration: length });
        range = null;
      }
    }
  }
  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return { variants, audio, segments, encrypted, ended, seconds };
}

if (typeof module !== 'undefined') module.exports = { parsePlaylist };
