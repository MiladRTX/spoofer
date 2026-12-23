# Uber Spoofer

A native Windows desktop app + Node.js engine that manages **one isolated browser identity per profile** for Uber Eats Denmark (`ubereats.com/dk`). Each identity gets its own deterministic browser fingerprint, its own persistent Chrome profile (cookies, `dId` session), and a live validation check against the site.

![Spoof desktop app](docs/screenshot.png)

---

## Download

Grab **`Spoof.exe`** from the **Releases** page of this repository and run it.

- Single file, self-contained — **nothing to install**: no .NET, no Node.js (both the Node runtime and the engine are bundled inside the exe)
- The only requirement is **Google Chrome** installed in the default location
- Not code-signed yet, so SmartScreen may warn the first time: **More info → Run anyway**
- On first launch the bundled engine is unpacked to `%LOCALAPPDATA%\Spoof\engine`; profiles created by the standalone app live there too (`...\engine\profiles`)

---

## Quick start

1. Run **`Spoof.exe`**. It lives in the notification area (tray) — right-click for the menu, left-click to open the window.
2. Click **`+ New identity`**. A profile is created (`p1`, `p2`, …) and validated against `ubereats.com/dk` automatically.
3. Click **`Open`**. A real Chrome window opens on that profile — own fingerprint, own cookies, own `dId`.
4. In that window click **Tilmeld dig** and complete the flow with a fresh email / phone / address / card.
5. **Close** closes that profile's window. Closing the main window hides Spoof to the tray; **Quit Spoof** exits.

Each card shows what the last validation found:

| Field | Meaning |
|---|---|
| status | `Open` / `Closed` — whether that profile's Chrome window is running |
| fingerprint | FingerprintJS Pro visitor id returned by the live check |
| cloudflare | `passed` / `challenged` — Cloudflare warm-up result |
| dId | Uber's device cookie value for that profile |
| score | FingerprintJS `suspect_score` (≤10 green, ≤20 amber, 20+ red) |

Row buttons: **Open / Close**, **Validate** (re-run the live check), **Delete** (removes profile + data). **Delete all** wipes every profile. Fingerprint id and `dId` are selectable/copyable.

---

## What it does

**One profile = one identity.**

- **Deterministic fingerprint** — a seed picks a curated, verified hardware preset (screen, DPR, cores, memory, GPU, shader precision); the seed also drives per-profile canvas / audio noise. Same profile → same fingerprint every time; new profile → new one.
- **Isolated session** — each profile is its own persistent Chrome `userdata` directory: separate cookies, `dId`, localStorage, storage and service worker state.
- **Real browser underneath** — headful Google Chrome with genuine TLS / HTTP2 / JA3-JA4 and real UA/client hints. Nothing is patched at the network layer.
- **Cloudflare warm-up** — the launcher loads the site once before arming the spoof, waits for clearance, then applies the init script to every later navigation.
- **Clean subframes** — stealth runs only on the top-level page of `ubereats.com` / `auth.uber.com` / `account.uber.com`. Payment widgets, hosted card-field iframes and captchas run untouched, so checkout forms stay fully interactive.
- **JS screen spoof instead of viewport emulation** — Chrome is sized with `--window-size`; `screen.*`, `outerWidth/Height`, `avail*`, `devicePixelRatio` are spoofed in page JS. CDP viewport emulation is not used (it shifts hit-testing inside cross-origin card iframes).
- **FingerprintJS Pro aware** — patches `navigator`, WebGL vendor/renderer, shader precision, canvas readback, AudioBuffer, and wraps `Worker` so blob workers used by the fingerprint agent see the same profile values. Native functions stay masked via a `Function.prototype.toString` proxy.

### What gets spoofed

| Signal | Handling |
|---|---|
| FingerprintJS Pro (main + worker) | per-profile preset + seeded canvas/audio noise |
| `dId`, cookies, storage | persistent per-profile `userdata/` |
| `navigator.webdriver`, automation flags | launch flags + property patch |
| `hardwareConcurrency`, `deviceMemory`, `languages` | `Navigator.prototype` getters, native `toString` masked |
| `screen.*`, `outerWidth/Height`, `devicePixelRatio` | JS getters (profile values) |
| WebGL `UNMASKED_VENDOR/RENDERER`, shader precision | patched `WebGLRenderingContext` / `WebGL2RenderingContext` |
| Canvas / Audio fingerprint | seeded ±1 pixel perturbation, stable per profile |
| Timezone / locale / `Accept-Language` | `Europe/Copenhagen`, `da-DK` |
| TLS / HTTP2 / UA / client hints | **left real** (genuine Chrome) |
| IP | optional `proxy` in `profile.json` (not required) |

---

## Repository layout

```
uber-spoof/
├─ app/
│  └─ Spoof/                 Windows desktop app (.NET 10 WPF)
│     ├─ Spoof.csproj
│     ├─ app.manifest        Per-Monitor V2 DPI
│     ├─ App.xaml(.cs)       startup, tray, single instance
│     ├─ MainWindow.xaml(.cs) Identities / Activity / About pages
│     ├─ Themes/             Palette.xaml, Controls.xaml (zinc dark)
│     ├─ Data/Store.cs       profiles, process handling, Node bridge
│     ├─ Interop/TitleBar.cs dark title bar
│     └─ Tray/TrayIcon.cs    tray icon + context menu
├─ src/                      Node.js engine
│  ├─ rng.js                 seeded PRNG
│  ├─ presets.json           curated hardware presets + provenance
│  ├─ fingerprint.js         seed → fingerprint bundle
│  ├─ stealth.js             init script: applies fingerprint, masks natives, worker patch
│  ├─ profile.js             profile store (profiles/<name>/profile.json + userdata/)
│  ├─ launch.js              persistent Chrome launcher + session logger
│  ├─ validate.js            live check (FJS visitor id, score, dId, Cloudflare)
│  ├─ behavior.js            human-like mouse/typing helpers
│  └─ signup.js              optional auth flow driver (email → OTP → phone → name → TOS)
├─ scripts/
│  ├─ publish.ps1            build single-file Spoof.exe → dist/
│  └─ dev/                   one-off debug/recon scripts (not needed for normal use)
├─ docs/                     screenshot
├─ dist/                     build output (gitignored)
├─ profiles/                 runtime identity data (gitignored — never commit/share)
├─ package.json
└─ LICENSE
```

---

## CLI (engine only)

Requires `npm install` once (only dependency: `playwright-core`).

```powershell
# create + validate a fresh profile (prints FJS visitor id, score, dId, Cloudflare)
node src/validate.js p1

# open the Chrome window for that profile
node src/launch.js p1 https://www.ubereats.com/dk/

# inspect what a seed produces (no browser)
node src/fingerprint.js my-seed
```

`launch.js` also appends every tracked request, navigation and click to
`profiles\<name>\session-log.jsonl` while the window is open.

### Profile data

`profiles\<name>\profile.json`:

```json
{
  "name": "p1",
  "seed": "ue-dk:p1:…",
  "createdAt": "…",
  "fingerprint": {
    "screen": { "w": 1680, "h": 1050, "dpr": 1 },
    "hardwareConcurrency": 12,
    "deviceMemory": 8,
    "webgl": { "unmaskedVendor": "…", "unmaskedRenderer": "…", "precisionVertex": {…}, "precisionFragment": {…} },
    "languages": ["da-DK", "da", "en-US", "en"],
    "locale": "da-DK",
    "timezone": "Europe/Copenhagen"
  },
  "proxy": null
}
```

`profiles\<name>\validation.json` holds the last live check report. `profiles\<name>\userdata\`
is the Chrome profile itself. **Never share or commit the `profiles/` folder** — it contains live session cookies.

Optional proxy per profile:

```json
"proxy": { "server": "http://host:port", "username": "u", "password": "p" }
```

---

## Build from source

Requirements: **Node.js 20+**, **.NET 10 SDK**, **Google Chrome**.

```powershell
npm install
npm run publish          # builds dist\Spoof.exe (self-contained single file)
dist\Spoof.exe
```

Or run the desktop app without publishing:

```powershell
dotnet run --project app\Spoof\Spoof.csproj
```

`npm run publish` runs `scripts/publish.ps1`, which kills a running `Spoof`, publishes
`win-x64` self-contained single-file to `dist\`, and prints the result.

---

## Troubleshooting

- **Stuck on “Et øjeblik …” / “Just a moment…”** — Cloudflare challenge. Close that profile's window and Open it again; the launcher re-warms the profile before arming the spoof.
- **Card fields don't accept clicks** — make sure you are on the current build (no CDP viewport emulation; payment/subframes excluded from stealth).
- **`Spoof.exe` won't start / Open does nothing** — Google Chrome must be installed (`C:\Program Files\Google\Chrome\Application\chrome.exe` or `CHROME_PATH` set). If the bundled engine got corrupted, delete `%LOCALAPPDATA%\Spoof` and run the exe again to re-extract.
- **Want to reset a profile** — Delete it in the app (removes `profiles\<name>`) or delete its `userdata\` folder to re-warm.

---

## License

[MIT](LICENSE)
