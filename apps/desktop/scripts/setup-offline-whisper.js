const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const BIN_DIR = path.resolve(__dirname, '../resources/bin');
const WHISPER_EXE = path.join(BIN_DIR, 'whisper-cli.exe');
const MODEL_NAME = 'ggml-tiny.en.bin';
const MODEL_FILE = path.join(BIN_DIR, MODEL_NAME);

const MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin';
const FALLBACK_WHISPER_ZIP_URL =
  'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip';

async function downloadFile(url, destPath, label) {
  console.log(`[setup-whisper] Downloading ${label}...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${label} (${res.status} ${res.statusText})`);
  }

  const tmpPath = `${destPath}.downloading`;
  const fileStream = fs.createWriteStream(tmpPath);
  await pipeline(Readable.fromWeb(res.body), fileStream);
  fs.renameSync(tmpPath, destPath);
  const sizeMb = (fs.statSync(destPath).size / (1024 * 1024)).toFixed(1);
  console.log(`[setup-whisper] Saved ${label} (${sizeMb} MB)`);
}

async function resolveWhisperZipUrl() {
  try {
    const res = await fetch(
      'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10',
      { headers: { 'User-Agent': 'ZAssist-Setup' } },
    );
    if (res.ok) {
      const releases = await res.json();
      for (const release of Array.isArray(releases) ? releases : []) {
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const x64Asset =
          assets.find((a) => /^whisper-bin-x64\.zip$/i.test(a.name)) ||
          assets.find(
            (a) =>
              /bin-x64.*\.zip$/i.test(a.name) &&
              !/blas|cuda|vulkan|opencl/i.test(a.name),
          );
        if (x64Asset && x64Asset.browser_download_url) {
          return x64Asset.browser_download_url;
        }
      }
    }
  } catch (err) {
    console.warn(
      '[setup-whisper] Could not query GitHub releases, using fallback URL:',
      err.message,
    );
  }
  return FALLBACK_WHISPER_ZIP_URL;
}

function findFilesRecursive(dir, predicate, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findFilesRecursive(fullPath, predicate, results);
    } else if (predicate(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

async function setupWhisperBinary() {
  if (fs.existsSync(WHISPER_EXE)) {
    console.log('[setup-whisper] whisper-cli.exe already present.');
    return;
  }

  const zipUrl = await resolveWhisperZipUrl();
  const zipPath = path.join(BIN_DIR, 'whisper-bin-x64.zip');
  const extractDir = path.join(BIN_DIR, '_extract_tmp');

  fs.rmSync(extractDir, { recursive: true, force: true });
  await downloadFile(zipUrl, zipPath, `whisper.cpp Windows x64 (${zipUrl})`);

  fs.mkdirSync(extractDir, { recursive: true });
  execSync(
    `powershell -NoProfile -Command "Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force"`,
    { stdio: 'inherit' },
  );

  const cliCandidates = findFilesRecursive(extractDir, (name) =>
    /^whisper-cli\.exe$/i.test(name),
  );
  const mainCandidates = findFilesRecursive(extractDir, (name) =>
    /^main\.exe$/i.test(name),
  );
  const chosenExe = cliCandidates[0] || mainCandidates[0];
  if (!chosenExe) {
    throw new Error('Could not find whisper-cli.exe inside downloaded archive.');
  }

  fs.copyFileSync(chosenExe, WHISPER_EXE);

  const dllFiles = findFilesRecursive(extractDir, (name) => /\.dll$/i.test(name));
  for (const dll of dllFiles) {
    fs.copyFileSync(dll, path.join(BIN_DIR, path.basename(dll)));
  }

  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.rmSync(zipPath, { force: true });
  console.log(`[setup-whisper] Installed whisper-cli.exe and ${dllFiles.length} DLL(s).`);
}

async function setupModel() {
  // Delete any legacy or bloated .bin model files
  for (const entry of fs.readdirSync(BIN_DIR)) {
    if (entry.endsWith('.bin') && entry !== MODEL_NAME) {
      fs.rmSync(path.join(BIN_DIR, entry), { force: true });
      console.log(`[setup-whisper] Removed unused model ${entry}.`);
    }
    if (entry.endsWith('.downloading')) {
      fs.rmSync(path.join(BIN_DIR, entry), { force: true });
    }
  }

  if (fs.existsSync(MODEL_FILE) && fs.statSync(MODEL_FILE).size > 60_000_000) {
    console.log(`[setup-whisper] ${MODEL_NAME} already present.`);
    return;
  }

  await downloadFile(MODEL_URL, MODEL_FILE, MODEL_NAME);
}

async function main() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  await setupWhisperBinary();
  await setupModel();

  execFileSync(WHISPER_EXE, ['--help'], { stdio: 'ignore' });
  console.log('[setup-whisper] Verified whisper-cli.exe --help succeeded.');
}

main().catch((err) => {
  console.error('[setup-whisper] Error:', err);
  process.exit(1);
});
