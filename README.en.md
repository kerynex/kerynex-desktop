<p align="center">
  <img src="src/renderer/src/assets/kerynex.svg" width="88" height="88" alt="Kerynex">
</p>

<h1 align="center">Kerynex Desktop</h1>

<p align="center">Chat on macOS, Windows and Linux. React renders conversations while the Electron main process manages accounts, connections and notifications.</p>

<p align="center"><a href="README.md">简体中文</a> · English</p>

[Quick start](#quick-start) · [Test and package](#test-and-package) · [Repository guide](#repository-guide) · [Contributing](CONTRIBUTING.md)

Start a message with `/md ` to send Markdown. Replies and mentions keep their plain-text format.

## Quick start

**Toolchain** · Node.js 24 / 26 · pnpm 10.18.3 · Buf CLI

Check out [kerynex-proto d1b29cf5608f](https://github.com/kerynex/kerynex-proto/tree/d1b29cf5608f7bc7def3a8cff5cc95cca7a87225) at `../kerynex-proto/`. Run these commands from `kerynex-desktop/`.

```sh
pnpm install --frozen-lockfile
pnpm prepare:local
pnpm dev
```

The preparation step generates TypeScript bindings and application icons. Inspect the UI in the development window. Login requires a running server.

## Configure a server

The default endpoint is `https://kerynex.codectn.com`. Sign in with your email and password. When email verification is enabled, you can also register, sign in or recover your password with an emailed code. On macOS, login tokens stay in memory without accessing Keychain. Sign in again after quitting. Other platforms also use memory-only sessions if secure storage is unavailable.

Packaged apps require HTTPS for the service and WSS for the gateway. Development builds served locally can use `http://localhost:port`. If you saved an HTTP address, change it in Service settings before signing in. Unsent text drafts are stored locally per service and account. Sending a message or clearing its text removes the draft. Drafts do not sync across devices.

Set `VITE_API_BASE_URL` in `.env.local` before starting the build to change it. A saved custom address takes precedence. Updates use `VITE_RELEASES_BASE_URL` and `VITE_RELEASE_CHANNEL`. Keep secrets out of these client-visible values.

Edits and recalls update the conversation preview. Drafts and read positions stay intact.

## Signed-in devices

Open **Settings → Signed-in devices** and check the sign-in times. Select **Remove** next to another device and confirm. That device will need to sign in again.

## File transfers

If the connection drops or storage returns a rate limit or temporary gateway error, downloads restart from the beginning using the same link. The client retries up to three times during the first minute while the link has more than two seconds left. If it expires, start the download again. Retrying large files uses additional bandwidth.

Uploads back off on HTTP 429. With a create-only signature, the client can also retry a lost connection or HTTP 408, 502, 503 or 504 up to three times. All retries reuse the original link and start at byte zero. The client allows at most eight retries in total, within the first minute and with more than two seconds left on the signature. A storage conflict stops the upload without confirming or sending it.

## Test and package

Stop the development process first.

```sh
pnpm exec tsc -b
pnpm test
pnpm build
```

Build output goes to `out/`. Use `pnpm generate` to refresh protocol bindings alone. Choose `pnpm dist:mac`, `pnpm dist:win` or `pnpm dist:linux` with the appropriate platform tools. Check the [packaging rules](electron-builder.yml) for the intended output, production dependencies and icons before distributing anything.

On macOS, run `pnpm dist:mac:local` to build ad hoc signed ZIP and DMG files for both architectures. Run `bash scripts/verify-local-mac.sh` to check the extracted signatures, architectures and versions. Use a Developer ID certificate and notarization for a verified publisher identity.

For icon changes, edit the [app icon](src/renderer/src/assets/kerynex.svg) or [monochrome tray mark](src/renderer/src/assets/tray.svg), then run `pnpm generate:icons`. Packaging uses the PNG, ICO and ICNS files in `build/`.

## Repository guide

| Path | Purpose |
| --- | --- |
| [`src/main/`](src/main/) | Main process, storage and networking |
| [`src/preload/`](src/preload/) | Bridge between the main and renderer processes |
| [`src/renderer/`](src/renderer/) | React views and state |
| [`src/shared/`](src/shared/) | Shared types and translations |
| [`src/generated/`](src/generated/) | Generated protocol bindings |

## Releases

Push a new stable `vMAJOR.MINOR.PATCH` tag to publish a [GitHub Release](https://github.com/kerynex/kerynex-desktop/releases) after the [workflow](.github/workflows/verify.yml) passes. Packages include Intel and Apple silicon DMGs and ZIPs, a Windows x64 installer, a Linux x64 AppImage and `desktop.json`. The macOS builds are ad hoc signed and not notarized. The Windows installer is unsigned.

Check the downloaded file against `SHA256SUMS` or verify its build provenance with the GitHub CLI.

```sh
gh attestation verify ./FILE --repo kerynex/kerynex-desktop
```

## Community

Project policies and issue forms are in Simplified Chinese.

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security reporting](SECURITY.md)

## License

[Third-party notices](third-party/COMPONENTS.txt) include [bundled scripts and styles](third-party/BUNDLED-NOTICES.txt). After dependency changes, review the main, preload and renderer modules, update the list as needed, run `node scripts/bundled-notices.cjs --write` and inspect the diff. Packaging checks the notices against the installed versions.

The source code and documentation are licensed under the [Mozilla Public License 2.0](LICENSE) (MPL-2.0). Third-party components retain their own licenses.

The license grants no trademark rights to the Kerynex name or logo. Please identify the publisher of any derivative distribution and avoid implying official endorsement.
