// Joins a video-only and a sound-only MP4 into one file. Many sites keep the two apart (Instagram,
// Facebook, Reddit, DASH and HLS streams). No re-encoding: the pieces are only put side by side.
// Works on fragmented MP4 (moof/mdat pieces) and on ordinary MP4 (one mdat).
(() => {
  const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  const put32 = (b, at, value) => {
    b[at] = value >>> 24; b[at + 1] = (value >>> 16) & 255; b[at + 2] = (value >>> 8) & 255; b[at + 3] = value & 255;
  };
  const name = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

  // The boxes sitting directly inside b[from, to). A box cut off at the end is ignored.
  function boxes(b, from = 0, to = b.length) {
    const list = [];
    for (let at = from; at + 8 <= to;) {
      let size = u32(b, at);
      let head = 8;
      if (size === 1) { size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12); head = 16; } else if (size === 0) size = to - at;
      if (size < head || at + size > to) break;
      list.push({ type: name(b, at + 4), start: at, head, end: at + size });
      at += size;
    }
    return list;
  }
  const inside = (b, box) => boxes(b, box.start + box.head, box.end);
  const child = (b, box, type) => inside(b, box).find((x) => x.type === type);
  const dig = (b, box, ...path) => path.reduce((at, type) => at && child(b, at, type), box);

  function readTrack(b, trak) {
    const tkhd = child(b, trak, 'tkhd');
    const mdia = child(b, trak, 'mdia');
    const mdhd = child(b, mdia, 'mdhd');
    const hdlr = child(b, mdia, 'hdlr');
    const longTkhd = b[tkhd.start + tkhd.head] === 1;
    const longMdhd = b[mdhd.start + mdhd.head] === 1;
    const idAt = tkhd.start + tkhd.head + (longTkhd ? 20 : 12);
    return {
      box: trak,
      idAt,
      id: u32(b, idAt),
      timescale: u32(b, mdhd.start + mdhd.head + (longMdhd ? 20 : 12)),
      handler: name(b, hdlr.start + hdlr.head + 8),
    };
  }

  function parse(b) {
    const top = boxes(b);
    const moov = top.find((x) => x.type === 'moov');
    if (!moov) return null;
    const tracks = inside(b, moov).filter((x) => x.type === 'trak').map((t) => readTrack(b, t));
    const fragments = [];
    for (let i = 0; i < top.length; i++) {
      if (top[i].type !== 'moof') continue;
      let end = top[i].end;
      for (let j = i + 1; top[j]?.type === 'mdat'; j++) end = top[j].end;
      fragments.push({ moof: top[i], start: top[i].start, end });
    }
    const mvhd = child(b, moov, 'mvhd');
    const longMvhd = b[mvhd.start + mvhd.head] === 1;
    return {
      top, moov, tracks, fragments, mvhd, longMvhd,
      mvex: child(b, moov, 'mvex'),
      mdats: top.filter((x) => x.type === 'mdat'),
      seconds: (longMvhd ? u32(b, mvhd.start + mvhd.head + 24) * 2 ** 32 + u32(b, mvhd.start + mvhd.head + 28) : u32(b, mvhd.start + mvhd.head + 16)) /
        u32(b, mvhd.start + mvhd.head + (longMvhd ? 20 : 12)),
    };
  }

  const box = (type, ...payload) => {
    const size = 8 + payload.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(size);
    put32(out, 0, size);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    let at = 8;
    for (const p of payload) { out.set(p, at); at += p.length; }
    return out;
  };
  const concat = (chunks) => {
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { bytes.set(c, at); at += c.length; }
    return bytes;
  };

  function hasSound(bytes) {
    const info = parse(bytes);
    return !!info && info.tracks.some((t) => t.handler === 'soun');
  }

  // The video's moov children, with the sound track added and the track count updated.
  function movieBox(video, v, trak, newId, extra) {
    const parts = [];
    let lastTrak = -1;
    for (const c of inside(video, v.moov)) {
      let bytes = video.slice(c.start, c.end);
      if (c.type === 'mvex' && extra.trex) bytes = box('mvex', ...inside(video, c).map((x) => video.slice(x.start, x.end)), extra.trex);
      if (c.type === 'mvhd') put32(bytes, c.head + (v.longMvhd ? 108 : 96), newId + 1);
      parts.push(bytes);
      if (c.type === 'trak') lastTrak = parts.length - 1;
    }
    parts.splice(lastTrak + 1, 0, trak);
    return parts;
  }

  // ---- Fragmented MP4: pieces of both files are interleaved by their start times. ----

  function readFragment(b, info, fragment) {
    const traf = child(b, fragment.moof, 'traf');
    const tfhd = traf && child(b, traf, 'tfhd');
    const tfdt = traf && child(b, traf, 'tfdt');
    if (!tfhd || !tfdt) throw new Error('A piece has no timing.');
    if (u32(b, tfhd.start + tfhd.head) & 1) throw new Error('A piece uses absolute positions.');
    const idAt = tfhd.start + tfhd.head + 4;
    const track = info.tracks.find((t) => t.id === u32(b, idAt));
    if (!track) throw new Error('A piece belongs to no track.');
    const at = tfdt.start + tfdt.head;
    const ticks = b[at] === 1 ? u32(b, at + 4) * 2 ** 32 + u32(b, at + 8) : u32(b, at + 4);
    return { time: ticks / track.timescale, idAt };
  }

  function joinFragmented(video, sound, v, a, audio) {
    const newId = Math.max(0, ...v.tracks.map((t) => t.id)) + 1;
    const trak = sound.slice(audio.box.start, audio.box.end);
    put32(trak, audio.idAt - audio.box.start, newId);

    let trex = inside(sound, a.mvex).find((x) => x.type === 'trex' && u32(sound, x.start + x.head + 4) === audio.id);
    trex = trex ? sound.slice(trex.start, trex.end) : box('trex', Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
    put32(trex, 12, newId);
    const moov = box('moov', ...movieBox(video, v, trak, newId, { trex }));

    const pieces = [];
    for (const f of v.fragments) pieces.push({ ...readFragment(video, v, f), bytes: video.subarray(f.start, f.end), order: 0 });
    for (const f of a.fragments) {
      const info = readFragment(sound, a, f);
      const bytes = sound.slice(f.start, f.end);
      put32(bytes, info.idAt - f.start, newId);
      pieces.push({ time: info.time, bytes, order: 1 });
    }
    pieces.sort((x, y) => x.time - y.time || x.order - y.order);

    const ftyp = v.top.find((x) => x.type === 'ftyp');
    return concat([ftyp ? video.subarray(ftyp.start, ftyp.end) : new Uint8Array(0), moov, ...pieces.map((p) => p.bytes)]);
  }

  // ---- Ordinary MP4: the sound's data is placed after the video's, and every chunk position is moved. ----

  function shiftOffsets(trak, delta) {
    const table = dig(trak, { start: 0, head: 8, end: trak.length }, 'mdia', 'minf', 'stbl');
    const stbl = table && (child(trak, table, 'stco') || child(trak, table, 'co64'));
    if (!stbl) throw new Error('A track has no chunk table.');
    const wide = stbl.type === 'co64';
    const count = u32(trak, stbl.start + stbl.head + 4);
    for (let i = 0; i < count; i++) {
      const at = stbl.start + stbl.head + 8 + i * (wide ? 8 : 4);
      const old = wide ? u32(trak, at) * 2 ** 32 + u32(trak, at + 4) : u32(trak, at);
      const next = old + delta;
      if (next < 0 || (!wide && next >= 2 ** 32)) throw new Error('The file is too big to join.');
      if (wide) { put32(trak, at, Math.floor(next / 2 ** 32)); put32(trak, at + 4, next % 2 ** 32); } else put32(trak, at, next);
    }
  }

  function joinPlain(video, sound, v, a, audio) {
    if (v.mdats.length !== 1 || a.mdats.length !== 1) throw new Error('The data is stored in several parts.');
    const newId = Math.max(0, ...v.tracks.map((t) => t.id)) + 1;
    const trak = sound.slice(audio.box.start, audio.box.end);
    put32(trak, audio.idAt - audio.box.start, newId);

    const ftyp = v.top.find((x) => x.type === 'ftyp');
    const head = ftyp ? video.subarray(ftyp.start, ftyp.end) : new Uint8Array(0);
    const vData = video.subarray(v.mdats[0].start, v.mdats[0].end);
    const aData = sound.subarray(a.mdats[0].start, a.mdats[0].end);

    const parts = movieBox(video, v, trak, newId, {});
    const moovLength = 8 + parts.reduce((n, p) => n + p.length, 0);
    const videoStart = head.length + moovLength;
    const soundStart = videoStart + vData.length;
    for (const part of parts) {
      if (name(part, 4) !== 'trak') continue;
      const own = part === trak;
      if (own) shiftOffsets(part, soundStart - a.mdats[0].start);
      else shiftOffsets(part, videoStart - v.mdats[0].start);
    }
    // The movie must last as long as the longer of the two.
    const mvhd = parts.find((p) => name(p, 4) === 'mvhd');
    const scale = u32(mvhd, v.longMvhd ? 28 : 20);
    const length = Math.round(Math.max(v.seconds, a.seconds) * scale);
    if (v.longMvhd) { put32(mvhd, 32, Math.floor(length / 2 ** 32)); put32(mvhd, 36, length % 2 ** 32); } else put32(mvhd, 24, length);
    return concat([head, box('moov', ...parts), vData, aData]);
  }

  // Returns { bytes, merged, note }. When the files cannot be joined the video is returned as it is.
  function mergeTracks(video, sound) {
    const keep = (note) => ({ bytes: video, merged: false, note });
    const isWebm = (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    try {
      const v = parse(video);
      if (!v) {
        return keep(isWebm(video)
          ? 'This site keeps video and sound in separate WebM files, which cannot be joined here, so the video has no sound.'
          : 'The video has no header, so it may not play.');
      }
      if (v.tracks.some((t) => t.handler === 'soun')) return keep();
      if (!sound) return keep('No sound file was found. Let the video play a few seconds, then try again.');
      const a = parse(sound);
      const audio = a?.tracks.find((t) => t.handler === 'soun');
      if (!audio) return keep('The sound file could not be read, so the video has no sound.');

      const moving = v.fragments.length && a.fragments.length && v.mvex && a.mvex;
      const still = !v.fragments.length && !a.fragments.length;
      if (!moving && !still) return keep('The video and its sound are stored in different ways and cannot be joined, so the video has no sound.');
      return { bytes: moving ? joinFragmented(video, sound, v, a, audio) : joinPlain(video, sound, v, a, audio), merged: true };
    } catch (e) {
      return keep(`The video and its sound could not be joined (${e.message}), so the video has no sound.`);
    }
  }

  // ---- Keeping only the first seconds of a video, without re-encoding. ----

  const be32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const words = (list) => concat(list.map(be32));
  const swapIn = (b, parent, change) => box(parent.type, ...inside(b, parent).map((c) => change(c) || b.slice(c.start, c.end)));
  const ZERO = be32(0);

  // What to keep of one track of an ordinary MP4: the samples that start before the limit.
  function trackPlan(b, trak, seconds) {
    const mdhd = dig(b, trak, 'mdia', 'mdhd');
    const stbl = dig(b, trak, 'mdia', 'minf', 'stbl');
    const find = (t) => child(b, stbl, t);
    const stts = find('stts'); const stsz = find('stsz'); const stsc = find('stsc'); const stco = find('stco') || find('co64');
    if (!stts || !stsz || !stsc || !stco) throw new Error('A track has no sample table.');
    const at = (x) => x.start + x.head;
    const timescale = u32(b, at(mdhd) + (b[at(mdhd)] === 1 ? 20 : 12));
    const limit = seconds * timescale;

    const times = [];
    let count = 0; let time = 0; let total = 0;
    for (let i = 0; i < u32(b, at(stts) + 4); i++) {
      const n = u32(b, at(stts) + 8 + i * 8);
      const delta = u32(b, at(stts) + 12 + i * 8);
      total += n;
      if (time >= limit) continue;
      const take = delta ? Math.min(n, Math.ceil((limit - time) / delta)) : n;
      times.push([take, delta]);
      count += take;
      time += take * delta;
    }
    const fixed = u32(b, at(stsz) + 4);
    const sizes = Array.from({ length: count }, (_, i) => fixed || u32(b, at(stsz) + 12 + i * 4));

    const wide = stco.type === 'co64';
    const chunkTotal = u32(b, at(stco) + 4);
    const offsetOf = (i) => (wide ? u32(b, at(stco) + 8 + i * 8) * 2 ** 32 + u32(b, at(stco) + 12 + i * 8) : u32(b, at(stco) + 8 + i * 4));
    const groups = Array.from({ length: u32(b, at(stsc) + 4) }, (_, i) => ({
      first: u32(b, at(stsc) + 8 + i * 12), per: u32(b, at(stsc) + 12 + i * 12), desc: u32(b, at(stsc) + 16 + i * 12),
    }));
    let used = 0; let done = 0; let last = 0; let per = 0; let g = 0;
    while (done < count) {
      if (used >= chunkTotal) throw new Error('The sample table is inconsistent.');
      used++;
      while (g + 1 < groups.length && groups[g + 1].first <= used) g++;
      per = groups[g].per;
      last = Math.min(per, count - done);
      done += last;
    }
    let end = used ? offsetOf(used - 1) : 0;
    for (let i = done - last; i < count; i++) end += sizes[i];
    const kept = groups.filter((x) => x.first <= used).map((x) => ({ ...x }));
    if (kept.length && last !== per) {
      const tail = kept[kept.length - 1];
      if (tail.first === used) tail.per = last; else kept.push({ first: used, per: last, desc: tail.desc });
    }

    const tables = { stsd: null };
    tables.stts = box('stts', ZERO, be32(times.length), words(times.flat()));
    tables.stsz = fixed ? box('stsz', ZERO, be32(fixed), be32(count)) : box('stsz', ZERO, ZERO, be32(count), words(sizes));
    tables.stsc = box('stsc', ZERO, be32(kept.length), words(kept.flatMap((x) => [x.first, x.per, x.desc])));
    const offsets = Array.from({ length: used }, (_, i) => offsetOf(i));
    tables[wide ? 'co64' : 'stco'] = wide
      ? box('co64', ZERO, be32(used), concat(offsets.flatMap((o) => [be32(Math.floor(o / 2 ** 32)), be32(o % 2 ** 32)])))
      : box('stco', ZERO, be32(used), words(offsets));
    const stss = find('stss');
    if (stss) {
      const marks = [];
      for (let i = 0; i < u32(b, at(stss) + 4); i++) { const v = u32(b, at(stss) + 8 + i * 4); if (v <= count) marks.push(v); }
      tables.stss = box('stss', ZERO, be32(marks.length), words(marks));
    }
    const ctts = find('ctts');
    if (ctts) {
      const rows = [];
      for (let i = 0, left = count; i < u32(b, at(ctts) + 4) && left > 0; i++) {
        const take = Math.min(u32(b, at(ctts) + 8 + i * 8), left);
        rows.push([take, u32(b, at(ctts) + 12 + i * 8)]);
        left -= take;
      }
      tables.ctts = box('ctts', Uint8Array.of(b[at(ctts)], 0, 0, 0), be32(rows.length), words(rows.flat()));
    }
    return { trak, stbl, tables, timescale, duration: time, end, whole: count === total };
  }

  // Writes a 32-bit or 64-bit number (hi, lo) into a copied box.
  const putLong = (bytes, at, long, value) => {
    if (long) { put32(bytes, at, Math.floor(value / 2 ** 32)); put32(bytes, at + 4, value % 2 ** 32); } else put32(bytes, at, value);
  };

  // The movie box with every track cut to the plan. Chunk positions are not yet moved.
  function cutMovie(b, moov, plans, movieScale) {
    const longest = Math.max(...plans.map((p) => (p.duration / p.timescale) * movieScale));
    const parts = inside(b, moov).map((c) => {
      const plan = c.type === "trak" && plans.find((p) => p.trak.start === c.start);
      if (c.type === 'mvhd') {
        const copy = b.slice(c.start, c.end);
        const long = copy[8] === 1;
        putLong(copy, long ? 32 : 24, long, Math.round(longest));
        return copy;
      }
      if (!plan) return b.slice(c.start, c.end);
      const movieDuration = Math.round((plan.duration / plan.timescale) * movieScale);
      const stbl = swapIn(b, plan.stbl, (x) => plan.tables[x.type] || (x.type === 'stsd' ? null : new Uint8Array(0)));
      return swapIn(b, c, (x) => {
        if (x.type === 'mdia') {
          return swapIn(b, x, (y) => {
            if (y.type === 'mdhd') { const copy = b.slice(y.start, y.end); const long = copy[8] === 1; putLong(copy, long ? 32 : 24, long, plan.duration); return copy; }
            if (y.type === 'minf') return swapIn(b, y, (z) => (z.type === 'stbl' ? stbl : null));
            return null;
          });
        }
        if (x.type === 'tkhd') { const copy = b.slice(x.start, x.end); const long = copy[8] === 1; putLong(copy, long ? 36 : 28, long, movieDuration); return copy; }
        if (x.type === 'edts') {
          const copy = b.slice(x.start, x.end);
          const elst = child(copy, { start: 0, head: 8, end: copy.length }, 'elst');
          if (elst && u32(copy, elst.start + 12) === 1) {
            const long = copy[elst.start + 8] === 1;
            const old = long ? u32(copy, elst.start + 16) * 2 ** 32 + u32(copy, elst.start + 20) : u32(copy, elst.start + 16);
            putLong(copy, elst.start + 16, long, Math.min(old, movieDuration));
          }
          return copy;
        }
        return null;
      });
    });
    return parts;
  }

  // The first seconds of an ordinary MP4 given its moov box. Returns how far into the data the video
  // reaches, and builds the shortened file once the data up to there is at hand.
  function cutPlan(b, moov, seconds) {
    const plans = inside(b, moov).filter((x) => x.type === 'trak').map((t) => trackPlan(b, t, seconds));
    const mvhd = child(b, moov, 'mvhd');
    const movieScale = u32(b, mvhd.start + mvhd.head + (b[mvhd.start + mvhd.head] === 1 ? 20 : 12));
    return { plans, movieScale, end: Math.max(...plans.map((p) => p.end)), whole: plans.every((p) => p.whole) };
  }

  function cutBuild(b, moov, plan, ftyp, payloadStart, payload) {
    const parts = cutMovie(b, moov, plan.plans, plan.movieScale);
    const head = ftyp || new Uint8Array(0);
    const moovLength = 8 + parts.reduce((n, p) => n + p.length, 0);
    const delta = head.length + moovLength + 8 - payloadStart;
    for (const part of parts) if (name(part, 4) === 'trak') shiftOffsets(part, delta);
    return concat([head, box('moov', ...parts), box('mdat', payload)]);
  }

  // Fragmented MP4: whole pieces that start before the limit are kept.
  function cutFragments(b, v, seconds) {
    const kept = v.fragments.filter((f) => readFragment(b, v, f).time < seconds);
    if (!kept.length) kept.push(v.fragments[0]);
    const ftyp = v.top.find((x) => x.type === 'ftyp');
    return concat([ftyp ? b.subarray(ftyp.start, ftyp.end) : new Uint8Array(0), b.subarray(v.moov.start, v.moov.end), ...kept.map((f) => b.subarray(f.start, f.end))]);
  }

  // The first seconds of a whole MP4 file in memory. Returns { bytes, note }.
  function cutMp4(bytes, seconds) {
    try {
      const v = parse(bytes);
      if (!v) return { bytes, note: 'The video has no header, so it was not shortened.' };
      if (v.fragments.length) return { bytes: cutFragments(bytes, v, seconds) };
      if (v.mdats.length !== 1) throw new Error('The data is stored in several parts.');
      const plan = cutPlan(bytes, v.moov, seconds);
      if (plan.whole) return { bytes };
      const start = v.mdats[0].start + v.mdats[0].head;
      const ftyp = v.top.find((x) => x.type === 'ftyp');
      return { bytes: cutBuild(bytes, v.moov, plan, ftyp && bytes.subarray(ftyp.start, ftyp.end), start, bytes.subarray(start, plan.end)) };
    } catch (e) {
      return { bytes, note: `The video could not be shortened (${e.message}).` };
    }
  }

  // True when a fragmented MP4 (perhaps only its first part) already reaches the given time.
  function reaches(bytes, seconds) {
    try {
      const v = parse(bytes);
      return !!v && v.fragments.some((f) => readFragment(bytes, v, f).time >= seconds);
    } catch { return false; }
  }

  window.reaches = reaches;
  window.cutMp4 = cutMp4;
  window.cutPlan = cutPlan;
  window.cutBuild = cutBuild;
  window.mp4Boxes = { boxes, parse, child };

  window.mergeTracks = mergeTracks;
  window.hasSound = hasSound;
})();
