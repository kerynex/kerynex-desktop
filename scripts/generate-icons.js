#!/usr/bin/env node

const fs = require('fs')
const path = require('path')

const BUILD_DIR = path.join(__dirname, '..', 'build')
async function main() {
  const sharp = require('sharp')
  const png2icons = require('png2icons')
  fs.mkdirSync(BUILD_DIR, { recursive: true })
  const assets = path.join(__dirname, '..', 'src', 'renderer', 'src', 'assets')
  const sourceBuffer = await sharp(path.join(assets, 'kerynex.svg'), { density: 768 })
    .resize(1024, 1024)
    .png()
    .toBuffer()
  const tray = path.join(assets, 'tray.svg')
  for (const [size, name] of [[18, 'trayTemplate.png'], [36, 'trayTemplate@2x.png']]) {
    await sharp(tray).resize(size, size).png().toFile(path.join(BUILD_DIR, name))
  }
  // --- Linux: 512x512 PNG ---
  const pngPath = path.join(BUILD_DIR, 'icon.png')
  await sharp(sourceBuffer).resize(512, 512).png().toFile(pngPath)
  console.log('Created:', pngPath)

  // --- Windows: ICO (multi-size: 16, 32, 48, 64, 128, 256) ---
  // png2icons expects the largest PNG buffer to generate ICO
  const icoBuffer = png2icons.createICO(
    await sharp(sourceBuffer).resize(256, 256).png().toBuffer(),
    png2icons.BILINEAR,
    0,
    true,
    true
  )
  if (icoBuffer) {
    const icoPath = path.join(BUILD_DIR, 'icon.ico')
    fs.writeFileSync(icoPath, icoBuffer)
    console.log('Created:', icoPath)
  } else {
    throw new Error('Failed to create ICO')
  }

  // --- macOS: ICNS ---
  const icnsBuffer = png2icons.createICNS(sourceBuffer, png2icons.BILINEAR, 0)
  if (icnsBuffer) {
    const icnsPath = path.join(BUILD_DIR, 'icon.icns')
    fs.writeFileSync(icnsPath, icnsBuffer)
    console.log('Created:', icnsPath)
  } else {
    throw new Error('Failed to create ICNS')
  }

  console.log('\nDone! Icons are ready in build/')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
