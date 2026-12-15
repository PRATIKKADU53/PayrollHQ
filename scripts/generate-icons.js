/**
 * Generate proper application icons at all required sizes
 * from the master icon.png file.
 * Run: node scripts/generate-icons.js
 */
const path = require('path');
const fs = require('fs');
const { Jimp } = require('jimp');
const pngToIco = require('png-to-ico').default || require('png-to-ico').imagesToIco;

const SOURCE = path.join(__dirname, '..', 'public', 'icon.png');
const LOGO_DIR = path.join(__dirname, '..', 'logo');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

async function main() {
  console.log('Reading source icon:', SOURCE);
  const image = await Jimp.read(SOURCE);
  
  // Generate PNGs for each size
  for (const size of SIZES) {
    const resized = image.clone().resize({ w: size, h: size });
    const outPath = path.join(LOGO_DIR, `icon ${size}x${size}.png`);
    await resized.write(outPath);
    console.log(`  Created: icon ${size}x${size}.png (${size}px)`);
  }
  
  // Generate main icon.png (largest size)
  const mainIcon = image.clone().resize({ w: 256, h: 256 });
  await mainIcon.write(path.join(LOGO_DIR, 'icon.png'));
  console.log('  Created: logo/icon.png (256px)');
  
  // Update public/icon.png and public/logo.png with HQ version
  await mainIcon.write(path.join(PUBLIC_DIR, 'icon.png'));
  await mainIcon.write(path.join(PUBLIC_DIR, 'logo.png'));
  console.log('  Updated: public/icon.png');
  console.log('  Updated: public/logo.png');
  
  // Generate .ico files from 256px PNG (includes multiple sizes)
  const icoBuffer = await pngToIco([
    path.join(LOGO_DIR, 'icon 16x16.png'),
    path.join(LOGO_DIR, 'icon 32x32.png'),
    path.join(LOGO_DIR, 'icon 48x48.png'),
    path.join(LOGO_DIR, 'icon 64x64.png'),
    path.join(LOGO_DIR, 'icon 128x128.png'),
    path.join(LOGO_DIR, 'icon 256x256.png'),
  ]);
  
  fs.writeFileSync(path.join(LOGO_DIR, 'icon.ico'), icoBuffer);
  console.log('  Created: logo/icon.ico');
  
  // Also create the 256 version
  const ico256Buffer = await pngToIco([
    path.join(LOGO_DIR, 'icon 256x256.png'),
  ]);
  fs.writeFileSync(path.join(LOGO_DIR, 'icon-256.ico'), ico256Buffer);
  console.log('  Created: logo/icon-256.ico');
  
  console.log('\nAll icons generated successfully!');
}

main().catch(err => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
