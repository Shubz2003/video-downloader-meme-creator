// Minimal DASH (.mpd) manifest reader: finds the best video and sound and the addresses of their pieces.
(() => {
  const seconds = (iso) => {
    const m = /^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(iso || '');
    return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
  };
  const kids = (el, tag) => (el ? [...el.children].filter((c) => c.localName === tag) : []);
  const first = (el, tag) => kids(el, tag)[0];
  const withBase = (el, base) => {
    const text = first(el, 'BaseURL')?.textContent.trim();
    return text ? new URL(text, base).href : base;
  };

  const fill = (template, vars) => template.replace(/\$(\w*)(?:%0(\d+)d)?\$/g, (all, key, width) => {
    if (key === '') return '$';
    if (!(key in vars)) return all;
    return width ? String(vars[key]).padStart(+width, '0') : String(vars[key]);
  });

  // The pieces of one track: the start piece (if any) followed by the media pieces, in order.
  function pieces(rep, set, period, base, length) {
    const templates = [rep, set, period].map((el) => first(el, 'SegmentTemplate')).filter(Boolean);
    const lists = [rep, set, period].map((el) => first(el, 'SegmentList')).filter(Boolean);
    const vars = { RepresentationID: rep.getAttribute('id') || '', Bandwidth: rep.getAttribute('bandwidth') || '' };
    const out = [];

    if (templates.length) {
      const get = (name) => templates.map((t) => t.getAttribute(name)).find((v) => v != null);
      const timeline = templates.map((t) => first(t, 'SegmentTimeline')).find(Boolean);
      const scale = Number(get('timescale')) || 1;
      let number = Number(get('startNumber') ?? 1);
      const init = get('initialization');
      if (init) out.push({ url: new URL(fill(init, vars), base).href, range: null, init: true });
      const media = get('media');
      if (!media) throw new Error('This video stream cannot be read.');
      const add = (time, length) => {
        out.push({ url: new URL(fill(media, { ...vars, Number: number, Time: time }), base).href, range: null, duration: length / scale });
        number++;
      };
      if (timeline) {
        let time = 0;
        for (const s of kids(timeline, 'S')) {
          if (s.getAttribute('t') != null) time = Number(s.getAttribute('t'));
          const d = Number(s.getAttribute('d'));
          let repeat = Number(s.getAttribute('r') || 0);
          if (repeat < 0) repeat = Math.max(Math.ceil((length * scale - time) / d) - 1, 0);
          for (let i = 0; i <= repeat; i++) { add(time, d); time += d; }
        }
      } else {
        const d = Number(get('duration'));
        if (!d || !length) throw new Error('The length of this video stream is unknown.');
        const count = Math.ceil(length / (d / scale));
        for (let i = 0; i < count; i++) add(i * d, d);
      }
      return out;
    }

    if (lists.length) {
      const list = lists[0];
      const initEl = first(list, 'Initialization');
      const range = (r) => (r ? `bytes=${r}` : null);
      if (initEl) out.push({ url: new URL(initEl.getAttribute('sourceURL') || '', base).href, range: range(initEl.getAttribute('range')), init: true });
      const each = Number(list.getAttribute('duration')) / (Number(list.getAttribute('timescale')) || 1) || 0;
      for (const s of kids(list, 'SegmentURL')) {
        out.push({ url: new URL(s.getAttribute('media') || '', base).href, range: range(s.getAttribute('mediaRange')), duration: each });
      }
      return out;
    }

    // A single file (on-demand profile): the address is the whole track.
    return [{ url: base, range: null }];
  }

  function parseMpd(text, baseUrl) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const mpd = doc.documentElement;
    if (doc.querySelector('parsererror') || mpd.localName !== 'MPD') throw new Error('This is not a valid video stream.');
    if (mpd.getAttribute('type') === 'dynamic') throw new Error('This is a live stream and cannot be downloaded.');

    const mpdBase = withBase(mpd, baseUrl);
    const total = seconds(mpd.getAttribute('mediaPresentationDuration'));
    // The main part of the video: advertisements are separate, shorter periods.
    const periods = kids(mpd, 'Period').map((p) => ({ el: p, length: seconds(p.getAttribute('duration')) || (kids(mpd, 'Period').length === 1 ? total : 0) }));
    if (!periods.length) throw new Error('This video stream is empty.');
    const period = periods.reduce((a, b) => (b.length > a.length ? b : a));
    const base = withBase(period.el, mpdBase);
    const length = period.length || total;

    const choose = (type) => {
      const options = [];
      for (const set of kids(period.el, 'AdaptationSet')) {
        for (const rep of kids(set, 'Representation')) {
          const mime = rep.getAttribute('mimeType') || set.getAttribute('mimeType') || '';
          const kind = (rep.getAttribute('contentType') || set.getAttribute('contentType') || mime.split('/')[0]);
          if (kind !== type) continue;
          options.push({
            rep, set, mp4: /mp4/i.test(mime) || /^(avc|hvc|hev|mp4a|av01|ec-3|ac-3)/i.test(rep.getAttribute('codecs') || set.getAttribute('codecs') || ''),
            height: Number(rep.getAttribute('height') || set.getAttribute('height')) || 0,
            bandwidth: Number(rep.getAttribute('bandwidth')) || 0,
          });
        }
      }
      return options;
    };
    const best = (options) => options.filter((o) => o.mp4).sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];

    const videos = choose('video');
    const sounds = choose('audio');
    const video = best(videos);
    if (!video) throw new Error(videos.length ? 'This video uses a format that cannot be saved as MP4.' : 'No video found in this stream.');
    const sound = best(sounds);
    const locked = (o) => o && (kids(o.rep, 'ContentProtection').length || kids(o.set, 'ContentProtection').length);
    if (locked(video) || locked(sound)) throw new Error('This video is protected and cannot be downloaded.');

    const track = (o) => o && {
      segments: pieces(o.rep, o.set, period.el, withBase(o.rep, withBase(o.set, base)), length),
      bandwidth: o.bandwidth,
    };
    return {
      video: track(video),
      sound: track(sound),
      seconds: length,
      soundSkipped: !sound && sounds.length > 0, // sound exists but not as MP4
    };
  }

  window.parseMpd = parseMpd;
})();
