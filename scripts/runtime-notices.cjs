const { copyFile, readFile, stat } = require('node:fs/promises')
const { verifyNotices } = require('./bundled-notices.cjs')
const { join } = require('node:path')

// On macOS the packager removes the distribution's top-level notices when
// renaming Electron.app. Preserve them in the bundle before signing.
module.exports = async function afterExtract({ appOutDir, electronPlatformName }) {
  verifyNotices()
  const notices = await readFile(join(__dirname, '..', 'third-party', 'COMPONENTS.txt'), 'utf8')
  for (const name of [
    '@bufbuild/protobuf',
    '@connectrpc/connect',
    '@connectrpc/connect-web',
    '@connectrpc/connect-node'
  ]) {
    const manifest = await readFile(
      join(__dirname, '..', 'node_modules', name, 'package.json'),
      'utf8'
    )
    const { version } = JSON.parse(manifest)
    if (!notices.split(/\r?\n/).includes(name + ' ' + version)) {
      throw new Error('Review supplemental notices for ' + name + ' ' + version)
    }
  }
  const mac = electronPlatformName === 'darwin'
  for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    const source = join(appOutDir, mac && name === 'LICENSE.electron.txt' ? 'LICENSE' : name)
    const info = await stat(source)
    if (!info.isFile() || !info.size) throw new Error('Missing runtime notice: ' + name)
    if (mac) await copyFile(source, join(appOutDir, 'Electron.app', 'Contents', 'Resources', name))
  }
}
