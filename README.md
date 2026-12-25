# Ivy Core

Building blocks for a desktop browser on [Electron](https://www.electronjs.org), written in TypeScript, with a small demo browser that uses them.

Ivy Core is the foundation of [Ivy](https://ivybrowser.app), a browser for Windows, macOS and Linux. Ivy's most unique features, like tab widgets, are hosted in a second layer: Ivy Shell.

## What is in it

| Part | File |
| --- | --- |
| Command line: which switches, links and profile folder a start may use | `src/main/launch.ts` |
| Settings in one JSON file, with atomic writes and a backup | `src/main/prefs.ts` |
| Site permissions: ask, remember per site, refuse what is unknown | `src/main/permissions.ts` |
| Signed releases: signature, version, size and hash checks, and downloads that can pause | `src/main/updateCore.ts` |
| Update requests through the system's proxy, and downloads at a quiet moment | `src/main/updateNet.ts`, `updateQuiet.ts` |
| Typed text to address or search, tracking parameters, "is this the same page?" | `src/main/url.ts` |
| Links and files from other apps | `src/shared/outsideLink.ts` |
| Default browser registration on Windows | `src/main/defaultBrowser.ts` |
| Stops empty and malformed targets before they reach the operating system | `src/main/shellGuard.ts` |
| Error log on this computer | `src/main/crashlog.ts` |
| Smaller helpers: spell-check languages, byte ranges, helper windows, timers | `src/main/` |
| The demo browser | `src/main.ts`, `src/demo/` |

## What is not in it

- Ivy's own features and design, its servers and its release keys.
- Extension support.
- An installer, or the step that replaces the app with a downloaded release. Only the checks and the download are here, and the demo doesn't use them.
- Extra media components for protected video. This uses the normal Electron build.

## Try it

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm ci
npm run check
npm test
npm start
```

The demo is there to show how the parts fit together. Don't use it as your daily browser: it has no download list, no private windows and no automatic updates.

Chromium downloads its spell-check dictionaries from a Google server when it needs them. Ivy Core itself sends nothing anywhere.

The normal build refuses every switch except `--profile`, also `--no-sandbox`. Where you can't avoid that one, for example in a Linux container, build with `node scripts/build.mjs --dev` and run `npx electron . --no-sandbox`.

## Build your own browser on it

Change `src/main/buildConfig.ts` first: the name, the app id, and the names Windows knows the app by. Then read Electron's [security checklist](https://www.electronjs.org/docs/latest/tutorial/security), and keep Electron up to date. Please pick your own name and logo: see [TRADEMARKS.md](TRADEMARKS.md).

To offer signed updates, call these from `src/main/updateCore.ts`, in this order:

1. `fetchRelease()` with your address, your public keys, the running version and the stored floor. It refuses a wrong signature and an old version.
2. Store the version it returns as the new floor.
3. `downloadFile()` for the package. It refuses a wrong size or hash.
4. `sha256File()` again right before you install, if the file has been waiting on disk.

## More

- Licence: [Apache-2.0](LICENSE). See also [NOTICE](NOTICE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security problems: [SECURITY.md](SECURITY.md). Please don't open a public issue for those.
