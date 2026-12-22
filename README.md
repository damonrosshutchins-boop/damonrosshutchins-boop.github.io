# GTA V browser port — GitHub Pages host

Static GitHub Pages host for the archived browser GTA V port (build `8b0b5899ed`).
The page is the mirror adapter from [playgta5/playgta5.github.io](https://github.com/playgta5/playgta5.github.io).

Open **https://damonrosshutchins-boop.github.io/** in Chrome or Edge.

## First run

1. Download the mirror archive (about 18.8 GiB): <https://archive.org/download/playgta5-offline/playgta5-offline.zip>
2. Click **Choose mirror (.zip/.rar)** and pick the downloaded zip.
   The files are extracted into this browser's local storage (about 20 GB). Nothing is uploaded.
   Keep the tab open until the import finishes.
3. The game starts from the stored files. Later visits on the same Chrome profile start directly.
   The game data stays on the device; the page itself still loads from GitHub Pages.

## Notes

- Chrome keeps the mirror in its profile folder. Use a Chrome profile on a drive with at least 25 GB free.
- Recent Chrome versions report a fixed 10 GiB storage estimate in `navigator.storage.estimate()`.
  That number is not the real limit; the enforced limit is about 60% of the disk that holds the profile.
- GitHub Pages cannot send the cross-origin isolation headers the engine needs. The service worker
  (`sw.js`) adds `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
  to same-origin responses.
- **Download local build** exports a ZIP64 package with the stored mirror. Extract it, then run
  `Launch-Local.cmd` on Windows, or `node server.js` with Node.js 22+.
