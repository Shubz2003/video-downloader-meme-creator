# Any Video Downloader and Meme Creator

A Chrome / Edge extension that puts a Download button on videos and GIFs.

## Install

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder. (From GitHub: **Code** → **Download ZIP**, then unzip it first.)
4. Reload any tab that was already open.
5. For private windows: **Details** → turn on **Allow in Incognito** (Brave: **Allow in Private**).

## What you get

Both **Download** and **Save meme** save an animated `.gif` made from the HD source, at its full resolution and 20 frames a second,
with no size limit. GIF has no sound, and the files can be hundreds of MB.

## What works

| Source | Result |
| --- | --- |
| Videos (files, HLS streams, `blob:` players, RedGifs) | GIF |
| GIF images | Downloaded as they are |
| Photos (150×120 or larger) | JPG |

For players using `blob:` addresses, play the video first and pick from the list if asked.

## Meme editor

The pencil button next to Download opens the video or picture in a popup editor (saved as GIF, or JPG for
still pictures): add text, drag it into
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
