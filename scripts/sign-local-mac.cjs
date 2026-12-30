const { execFileSync } = require('node:child_process')
const { readdirSync } = require('node:fs')
const { join } = require('node:path')

// Only the explicit local build uses ad hoc signing. Never replace a release identity.
module.exports = async function signLocalMac({ appOutDir, electronPlatformName, packager }) {
  if (electronPlatformName !== 'darwin' || packager.platformSpecificBuildOptions.identity !== null) {
    throw new Error('Local signing requires a macOS build with certificate signing explicitly disabled')
  }

  const app = join(appOutDir, packager.appInfo.productFilename + '.app')
  function sign(path) {
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', path])
  }

  // Seal nested code first. Frameworks have symlinks back to their version directories.
  function signContents(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        signContents(path)
        if (/\.(app|framework|xpc|appex)$/.test(entry.name)) sign(path)
      } else if (entry.isFile() && (/\.(dylib|node)$/.test(entry.name) ||
        entry.name === 'chrome_crashpad_handler' || entry.name === 'ShipIt')) {
        sign(path)
      }
    }
  }

  signContents(app)
  sign(app)
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
}
