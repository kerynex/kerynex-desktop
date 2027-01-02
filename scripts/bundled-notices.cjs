const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const destination = join(root, 'third-party', 'BUNDLED-NOTICES.txt')
const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const packageFile = (name, file) => read(join(root, 'node_modules', name, file))
const label = (name) => name + ' ' + JSON.parse(packageFile(name, 'package.json')).version

// These dependencies contribute code or styles even without a separate directory in app.asar.
function renderNotices() {
  const sections = ['Supplemental notices for bundled JavaScript, styles and generated helpers']
  for (const name of [
    '@electron-toolkit/preload',
    '@electron-toolkit/utils',
    'swiper',
    'dom7',
    'ssr-window',
    'tailwindcss',
    'tailwindcss-animate'
  ]) {
    const license = packageFile(name, 'LICENSE').trim()
    if (!license.includes('Permission is hereby granted')) {
      throw new Error('Review the license for ' + name)
    }
    sections.push(label(name) + '\n\n' + license)
  }

  const qrLicense = packageFile('qrcode.react', 'LICENSE').trim()
  if (!qrLicense.startsWith('ISC License') || !qrLicense.includes('QR Code Generator')) {
    throw new Error('Review qrcode.react and its bundled generator')
  }
  sections.push(label('qrcode.react') + '\n\n' + qrLicense)
  const mit = packageFile('swiper', 'LICENSE')
  sections.push('QR Code generator library (TypeScript)\nMIT License\nCopyright (c) Project Nayuki.\n\n' +
    mit.slice(mit.indexOf('Permission is hereby granted')).trim())

  // Keep the core and CommonJS helper notices from the installed toolchain.
  for (const name of ['vite', 'rollup']) {
    const licenses = packageFile(name, 'LICENSE.md')
    const boundary = licenses.indexOf('# Licenses of bundled dependencies')
    if (boundary < 1) throw new Error('Review the license for ' + name)
    sections.push(label(name) + '\n\n' + licenses.slice(0, boundary).trim())
    if (name === 'vite') {
      const plugins = licenses
        .split(/^--+$/m)
        .find((text) => text.includes('@rollup/plugin-commonjs'))
      if (!plugins?.includes('Permission is hereby granted')) {
        throw new Error('Review the CommonJS plugin notice in Vite')
      }
      sections.push(plugins.trim().replace(/^> ?/gm, ''))
    }
  }
  return sections.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n'
}

function verifyNotices() {
  if (read(destination) !== renderNotices()) {
    throw new Error('Review bundled licenses and regenerate third-party/BUNDLED-NOTICES.txt')
  }
}

if (require.main === module) {
  if (process.argv[2] === '--write') writeFileSync(destination, renderNotices())
  else verifyNotices()
}

module.exports = { verifyNotices }
