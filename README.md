# Video Downloader + Meme Creator

A Chrome / Edge / Brave extension that puts a Download button on videos and GIFs.

## Install

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder. (From GitHub: **Code** → **Download ZIP**, then unzip it first.)
4. Reload any tab that was already open.
5. For private windows: **Details** → turn on **Allow in Incognito** (Brave: **Allow in Private**).

## Turning it on

Click the extension's icon in the toolbar to show the buttons on the current page; the icon shows
**ON**. Click again to hide them. Reloading or leaving the page turns it off.

## What you get

**Download** saves videos as they are (MP4 when the site serves one) and shows them in the browser's own
downloads list like any other download. Video files are downloaded by the browser itself. Streams
(many small pieces) are fetched by the page and streamed into a normal browser download as they arrive,
so the file grows in the downloads list; its total size is unknown until it ends. Streams made of `.ts`
pieces are converted to MP4 on the way, without re-encoding. Cancelling the download in the browser stops it. There is no list to choose from: when several videos are
found on a page, the biggest file (or the newest stream) is taken.

### Video and sound kept apart

Many sites send the picture and the sound as separate files. The extension fetches both and joins them
into one MP4 with sound, without re-encoding. It handles:

- two separate files (Instagram, Facebook, Reddit and others), including videos asked for in byte ranges,
  for which it fetches the whole file instead of a loose piece;
- DASH streams (`.mpd`), picking the best picture and sound;
- HLS streams whose sound is a separate track.

If the sound file has not been seen yet, play the video a few seconds and click again; the message says so.
Joining happens in memory, so it is limited to about 1.5 GB. Separate WebM files, protected (DRM) streams
and live streams are not handled.

### Short clip (local option)

On videos longer than 7 seconds a third round button, **7s**, saves only the first 7 seconds as an MP4,
without re-encoding. An ordinary MP4 file is cut exactly (only the part needed is fetched when its index is at
the start); streams and fragmented files are cut at the next piece boundary, so a clip can run a few seconds over.

### Pictures that are really videos

An animated WebP, PNG or AVIF is saved as it is (a JPG would keep one frame), and in the meme editor it
becomes a GIF meme. A thumbnail lying over a video downloads that video, not the thumbnail.

## What works

| Source | Result |
| --- | --- |
| Videos (files, HLS streams, `blob:` players, RedGifs) | MP4 (or the site's own format, e.g. WebM) |
| GIF images | Downloaded as they are |
| Photos (150×120 or larger) | JPG |

For players using `blob:` addresses, play the video first, then click Download.

## Meme editor

The pencil button next to Download opens the video or picture in a popup editor (**Save meme** makes a GIF for
videos and animated GIFs, or a JPG for still pictures). To keep GIFs from becoming huge, a video meme
uses at most the first 30 seconds, at most 720 px on its longest side, at 20 frames a second: add text, drag it into
place and save. Saving carries on in the background with a progress note in the corner; closing or
reloading that page cancels it. The same editor works on your own files by opening
`meme-editor/index.html`.

## What does not work

- DRM sites (Netflix, Prime Video, Hotstar, etc.) and encrypted streams.
- YouTube.
- DASH (.mpd) streams.

Download only what you have the right to save.

## License

[MIT](LICENSE)
