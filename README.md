# GTA V browser port — GitHub Pages host

Static GitHub Pages host for the archived browser GTA V port (build `8b0b5899ed`).
The page is the mirror adapter from [playgta5/playgta5.github.io](https://github.com/playgta5/playgta5.github.io).

Open **https://damonrosshutchins-boop.github.io/** in Chrome or Edge. Nothing to pick and nothing to upload.

## First run (automatic)

1. The page downloads the game data (about 20 GB) from the public archive.org copy
   (`https://archive.org/download/playgta5-offline/playgta5-offline.zip`) into this browser's local storage.
   It reads the files one by one through archive.org's zip viewer (`view_archive.php`), which allows CORS.
   The file list is in `mirror-index.txt`.
2. Keep the tab open until the download finishes (about 20 minutes on a fast link). The game then starts.
   If the tab is closed early, the next visit continues from the files that are already saved.
3. Later visits on the same Chrome profile start directly from the saved files.
   The game data stays on the device; the page itself still loads from GitHub Pages.

If the automatic download fails, the page shows a fallback **Choose mirror (.zip/.rar)** button.
Pick a local copy of the archive (for example `playgta5-offline.zip` from archive.org); it is processed on the device.

## Notes

- Chrome keeps the mirror in its profile folder. Use a Chrome profile on a drive with at least 25 GB free.
- Recent Chrome versions report a fixed 10 GiB storage estimate in `navigator.storage.estimate()`.
  That number is not the real limit; the enforced limit is about 60% of the disk that holds the profile.
- GitHub Pages cannot send the cross-origin isolation headers the engine needs. The service worker
  (`sw.js`) adds `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
  to same-origin responses.
- **Download local build** exports a ZIP64 package with the stored mirror. Extract it, then run
  `Launch-Local.cmd` on Windows, or `node server.js` with Node.js 22+.
