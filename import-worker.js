/* ZIP is read by zip.js; RAR is read by the bundled libarchive WASM module. All writes stay in OPFS.
   The automatic mode downloads the mirror files from the public archive.org copy (view_archive.php, CORS enabled),
   one member at a time, and skips files that are already saved in this browser. */
const STORE = 'playgta5-mirror';
const MAX_FILES = 50000;
const MAX_TOTAL_BYTES = 64 * 1024 ** 3;
const REQUIRED = ['b/8b0b5899ed/game.js', 'b/8b0b5899ed/game.wasm', 'data/manifest.json'];
const REMOTE_ID = 'playgta5-offline';
const REMOTE_ZIP = 'playgta5-offline.zip';
const REMOTE_PREFIX = 'playgta5-offline/mirror/playgta5.com/';
const REMOTE_LANES = 24;
const REMOTE_FALLBACK_SERVERS = ['ia600507.us.archive.org', 'ia800507.us.archive.org'];
let totalBytes = 0;
let filesDone = 0;
let lastReport = 0;
let seen = new Set();
let found = new Set();

function send(type, extra = {}) {
  postMessage({ type, filesDone, bytesWritten: totalBytes, ...extra });
}

function mirrorPath(archiveName) {
  if (typeof archiveName !== 'string') return null;
  const clean = archiveName.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..' || part.includes(':') || part.includes('\0'))) throw new Error(`Unsafe archive path: ${archiveName}`);
  const rootIndex = parts.findIndex((part) => part === 'b' || part === 'data');
  if (rootIndex < 0) return null;
  const result = parts.slice(rootIndex).join('/');
  if (!result || result.split('/').some((part) => !part || part === '..')) return null;
  return result;
}

async function ensureParent(root, relativePath) {
  const parts = relativePath.split('/');
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
  return { dir, name: parts.at(-1) };
}

async function createFileSink(root, relativePath, counter) {
  const { dir, name } = await ensureParent(root, relativePath);
  const handle = await dir.getFileHandle(name, { create: true });
  const target = await handle.createWritable({ keepExistingData: false });
  const writer = target.getWriter();
  let pendingReport = 0;
  const sink = new WritableStream({
    async write(chunk) {
      if (totalBytes + chunk.byteLength > MAX_TOTAL_BYTES) throw new Error('The extracted mirror is larger than the 64 GiB safety limit.');
      await writer.write(chunk);
      totalBytes += chunk.byteLength;
      if (counter) counter.bytes += chunk.byteLength;
      pendingReport += chunk.byteLength;
      if (pendingReport >= 8 * 1024 * 1024 || performance.now() - lastReport > 700) {
        pendingReport = 0;
        lastReport = performance.now();
        send('progress', { currentFile: relativePath });
      }
    },
    close() { return writer.close(); },
    abort(reason) { return writer.abort(reason); },
  });
  return sink;
}

async function prepareStore() {
  const originRoot = await navigator.storage.getDirectory();
  try { await originRoot.removeEntry(STORE, { recursive: true }); } catch (error) { if (error.name !== 'NotFoundError') throw error; }
  return originRoot.getDirectoryHandle(STORE, { create: true });
}

async function prepareResumeStore() {
  const originRoot = await navigator.storage.getDirectory();
  return originRoot.getDirectoryHandle(STORE, { create: true });
}

async function existingSize(root, relativePath) {
  try {
    const parts = relativePath.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
    return file.size;
  } catch (error) {
    if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') return -1;
    throw error;
  }
}

async function writeEntry(root, archiveName, size, streamTo) {
  const path = mirrorPath(archiveName);
  if (!path) return false;
  if (++filesDone > MAX_FILES) throw new Error(`Archive exceeds the ${MAX_FILES.toLocaleString()} file safety limit.`);
  if (seen.has(path)) throw new Error(`Duplicate archive path: ${path}`);
  seen.add(path);
  if (Number.isFinite(size) && size > 0 && totalBytes + size > MAX_TOTAL_BYTES) throw new Error('The extracted mirror is larger than the 64 GiB safety limit.');
  const sink = await createFileSink(root, path);
  await streamTo(sink);
  found.add(path);
  send('progress', { currentFile: path });
  return true;
}

async function extractZip(file, root) {
  importScripts('/vendor/zip/zip.min.js');
  if (!self.zip?.ZipReader || !self.zip?.BlobReader) throw new Error('Could not load the bundled ZIP reader.');
  const reader = new self.zip.ZipReader(new self.zip.BlobReader(file), { useWebWorkers: false });
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (entry.directory) continue;
      const path = mirrorPath(entry.filename);
      if (!path) continue;
      await writeEntry(root, entry.filename, Number(entry.uncompressedSize), (sink) => entry.getData(sink));
    }
  } finally {
    await reader.close();
  }
}

async function extractRar(file, root) {
  importScripts('/vendor/libarchive/archive.js');
  if (typeof self.createLibarchiveModule !== 'function') throw new Error('Could not load the bundled RAR reader.');
  const module = await self.createLibarchiveModule({
    locateFile: (name) => new URL(`/vendor/libarchive/${name}`, self.location.origin).href,
  });
  const fs = module.FS;
  fs.mkdir('/input');
  const workfs = module.WORKERFS || fs.filesystems?.WORKERFS;
  if (!workfs) throw new Error('This RAR build is missing Emscripten WorkerFS.');
  fs.mount(workfs, { files: [file] }, '/input');
  const inputPath = `/input/${file.name}`;
  const pathBuffer = module._malloc(new TextEncoder().encode(inputPath).length + 1);
  const chunkSize = 1024 * 1024;
  const outputBuffer = module._malloc(chunkSize);
  try {
    module.stringToUTF8(inputPath, pathBuffer, new TextEncoder().encode(inputPath).length + 1);
    if (module._rar_open(pathBuffer) !== 1) throw new Error(module.UTF8ToString(module._rar_error()));
    for (;;) {
      const next = module._rar_next();
      if (next === 0) break;
      if (next < 0) throw new Error(module.UTF8ToString(module._rar_error()));
      const rawPath = module.UTF8ToString(module._rar_path());
      const type = module._rar_type();
      const size = module._rar_size();
      const relativePath = mirrorPath(rawPath);
      if (type !== 1 || !relativePath) continue;
      await writeEntry(root, rawPath, size, async (sink) => {
        const writer = sink.getWriter();
        try {
          for (;;) {
            const count = module._rar_read(outputBuffer, chunkSize);
            if (count === 0) break;
            if (count < 0) throw new Error(module.UTF8ToString(module._rar_error()));
            await writer.write(module.HEAPU8.slice(outputBuffer, outputBuffer + count));
          }
        } finally {
          await writer.close();
        }
      });
    }
  } finally {
    module._rar_close();
    module._free(outputBuffer);
    module._free(pathBuffer);
  }
}

async function writeState(root, archiveName) {
  const missing = REQUIRED.filter((path) => !found.has(path));
  if (missing.length) throw new Error(`This archive is missing required mirror files: ${missing.join(', ')}`);
  const record = {
    format: 1,
    importedAt: new Date().toISOString(),
    archiveName,
    files: filesDone,
    bytes: totalBytes,
    required: REQUIRED,
  };
  const handle = await root.getFileHandle('.mirror-state.json', { create: true });
  const writer = await handle.createWritable();
  await writer.write(JSON.stringify(record, null, 2));
  await writer.close();
}

// ---- automatic mode: stream the mirror files from the public archive.org copy ----
async function remoteConfig() {
  let servers = REMOTE_FALLBACK_SERVERS.slice();
  let dir = `/2/items/${REMOTE_ID}`;
  try {
    const res = await fetch(`https://archive.org/metadata/${REMOTE_ID}`, { cache: 'no-store' });
    if (res.ok) {
      const meta = await res.json();
      const listed = Array.isArray(meta.workable_servers) && meta.workable_servers.length ? meta.workable_servers : [meta.d1, meta.d2, meta.server];
      const good = [...new Set(listed.filter((host) => typeof host === 'string' && /^[a-z0-9.-]+$/i.test(host)))];
      if (good.length) servers = good;
      if (typeof meta.dir === 'string' && meta.dir.startsWith('/')) dir = meta.dir;
    }
  } catch (error) { /* keep the known servers */ }
  return { servers, archive: `${dir}/${REMOTE_ZIP}` };
}

function memberUrls(config, member) {
  const enc = encodeURIComponent(member);
  const urls = config.servers.map((host) => `https://${host}/view_archive.php?archive=${config.archive}&file=${enc}`);
  urls.push(`https://archive.org/download/${REMOTE_ID}/${REMOTE_ZIP}/${enc}`);
  return urls;
}

async function fetchMember(urls, path, size, root, sourceOffset = 0) {
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** (attempt - 1) + Math.random() * 300));
    const counter = { bytes: 0 };
    try {
      const res = await fetch(urls[(attempt + sourceOffset) % urls.length], { cache: 'no-store' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get('content-type') || '';
      if (/^text\/html/i.test(type) && !/\.html?$/i.test(path)) throw new Error('archive.org sent an error page');
      await res.body.pipeTo(await createFileSink(root, path, counter));
      if (counter.bytes !== size) throw new Error(`received ${counter.bytes} of ${size} bytes`);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not download ${path} from archive.org: ${lastError?.message || lastError}`);
}

async function importRemote(indexUrl) {
  const [config, indexResponse] = await Promise.all([
    remoteConfig(),
    fetch(indexUrl, { cache: 'no-store' }),
  ]);
  if (!indexResponse.ok) throw new Error(`Could not load the mirror file list (HTTP ${indexResponse.status}).`);
  const entries = [];
  let indexBytes = 0;
  for (const line of (await indexResponse.text()).split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 1) continue;
    const size = Number(line.slice(0, tab)), path = line.slice(tab + 1).trim();
    if (!Number.isSafeInteger(size) || size < 0 || !path) continue;
    entries.push({ path, size, member: REMOTE_PREFIX + path });
    indexBytes += size;
  }
  if (!entries.length) throw new Error('The mirror file list is empty.');
  if (entries.length > MAX_FILES) throw new Error('The mirror file list is larger than the safety limit.');
  totalBytes = 0; filesDone = 0; seen = new Set(); found = new Set(); lastReport = performance.now();
  send('start', { archiveName: `archive.org/${REMOTE_ID}`, archiveBytes: indexBytes, archiveFiles: entries.length });
  const root = await prepareResumeStore();
  send('progress', { currentFile: 'Checking files already saved in this browser…' });
  const queue = [];
  let cursor = 0;
  const scan = async () => {
    for (;;) {
      const entry = entries[cursor++];
      if (!entry) return;
      if (await existingSize(root, entry.path) === entry.size) {
        filesDone++; totalBytes += entry.size; seen.add(entry.path); found.add(entry.path);
        send('progress', { currentFile: 'Checking files already saved in this browser…' });
      } else queue.push(entry);
    }
  };
  await Promise.all(Array.from({ length: 24 }, scan));
  let next = 0, failure = null;
  const lane = async (laneIndex) => {
    for (;;) {
      if (failure) return;
      const entry = queue[next++];
      if (!entry) return;
      if (seen.has(entry.path)) continue;
      if (totalBytes + entry.size > MAX_TOTAL_BYTES) throw new Error('The extracted mirror is larger than the 64 GiB safety limit.');
      seen.add(entry.path);
      await fetchMember(memberUrls(config, entry.member), entry.path, entry.size, root, laneIndex);
      filesDone++; found.add(entry.path);
      send('progress', { currentFile: entry.path });
    }
  };
  const lanes = Array.from({ length: Math.min(REMOTE_LANES, Math.max(1, queue.length)) }, (_, i) => lane(i).catch((error) => { failure = failure || error; }));
  await Promise.all(lanes);
  if (failure) throw failure;
  await writeState(root, `${REMOTE_ID} (archive.org)`);
  send('complete', { archiveName: `${REMOTE_ID} (archive.org)` });
}

self.onmessage = async (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'import-remote') {
    try {
      if (!navigator.storage?.getDirectory) throw new Error('This browser does not support persistent file storage. Use current Chrome or Edge over HTTPS.');
      await importRemote(data.indexUrl || '/mirror-index.txt');
    } catch (error) {
      send('error', { message: error?.message || String(error) });
    }
    return;
  }
  if (data.type !== 'import' || !(data.file instanceof Blob)) return;
  const { file } = data;
  const ext = file.name.toLowerCase().split('.').pop();
  try {
    if (ext !== 'zip' && ext !== 'rar') throw new Error('Choose a .zip or .rar mirror archive.');
    if (!navigator.storage?.getDirectory) throw new Error('This browser does not support persistent Origin Private File System storage. Use current Chrome or Edge over HTTPS.');
    totalBytes = 0; filesDone = 0; seen = new Set(); found = new Set(); lastReport = performance.now();
    send('start', { archiveName: file.name, archiveBytes: file.size });
    const root = await prepareStore();
    if (ext === 'zip') await extractZip(file, root);
    else await extractRar(file, root);
    await writeState(root, file.name);
    send('complete', { archiveName: file.name });
  } catch (error) {
    send('error', { message: error?.message || String(error) });
  }
};
