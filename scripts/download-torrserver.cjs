const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const VERSION = 'MatriX.152';
const FILE_NAME = 'TorrServer-windows-amd64.exe';
const URL = `https://github.com/YouROK/TorrServer/releases/download/${VERSION}/${FILE_NAME}`;
const SHA256 = 'aaedd084184a25356f2c2b8aaaff411a3106f63919c8ff3203dd4b52a12b3d74';

const targetDirectory = path.join(__dirname, '..', 'vendor', 'torrserver');
const targetPath = path.join(targetDirectory, FILE_NAME);
const temporaryPath = targetPath + '.download';

async function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function main() {
  await fsp.mkdir(targetDirectory, { recursive: true });

  try {
    if (await sha256(targetPath) === SHA256) {
      console.log(`TorrServer ${VERSION} is already downloaded and verified.`);
      return;
    }
  } catch {
    // The binary is not present yet.
  }

  console.log(`Downloading TorrServer ${VERSION} for Windows x64...`);
  try {
    const response = await fetch(URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10 * 60 * 1000)
    });

    if (!response.ok || !response.body) {
      throw new Error(`Download failed: HTTP ${response.status}`);
    }

    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(temporaryPath)
    );

    const actualHash = await sha256(temporaryPath);
    if (actualHash !== SHA256) {
      throw new Error(`TorrServer SHA-256 mismatch. Expected ${SHA256}, received ${actualHash}`);
    }

    await fsp.rm(targetPath, { force: true });
    await fsp.rename(temporaryPath, targetPath);
    console.log(`TorrServer ${VERSION} downloaded and SHA-256 verified.`);
  } catch (error) {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
