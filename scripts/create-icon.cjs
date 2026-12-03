const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const pngToIco = require('png-to-ico');

const source = path.join(__dirname, '..', 'icons', 'android-chrome-384x384.png');
const destination = path.join(__dirname, '..', 'icons', 'icon.ico');
// Include standard Windows shell sizes plus the required 256px high-resolution image.
const sizes = [16, 24, 32, 48, 64, 128, 256];

async function main() {
  const images = await Promise.all(
    sizes.map((size) =>
      sharp(source)
        .resize(size, size, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer()
    )
  );

  const icon = await pngToIco(images);
  await fs.writeFile(destination, icon);
  console.log(`Created ${destination} with sizes: ${sizes.join(', ')} px`);
}

main().catch((error) => {
  console.error('Failed to generate Windows icon:', error);
  process.exitCode = 1;
});
