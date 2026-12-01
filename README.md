# SLReader

SLReader is a free, open source desktop app for reading journal PDFs, screening them (Include / Exclude), and extracting data for Systematic Literature Reviews (PRISMA).

> **Status: alpha.** Reading, highlighting, screening, and exporting work. AI features are not built yet. There is no signed release: the installer comes from [GitHub Actions](#continuous-integration). Keep your own copies of your PDFs and export a backup often.

## Features

- Multiple libraries, each a plain folder on your disk (SQLite database plus copies of your PDFs), up to 250 papers per library
- PDF reader with zoom, text search, normal/dark/sepia page modes, and the last read page remembered
- Highlights in 1 to 8 categories per library (name and color), with notes and extraction tags
- Include / Exclude / Undecided decisions with exclusion reasons, assessment notes, and a live summary
- Inclusion criteria, exclusion reasons, and extraction tags per library, with a starter template (E1–E9)
- Reference list import (CSV or pasted from Excel) and `[#n]` links between notes
- Export decisions and extraction tables to CSV, highlights and notes to Markdown, and a JSON backup you can restore
- Import of backups from the earlier `slr-prisma-reader.html` web app
- Keyboard shortcuts, light and dark themes, and a stacked layout for narrow windows

### Planned

- Optional AI assistance with a provider you choose (Claude or any OpenAI-compatible endpoint, including local models): chat with a paper, chat across a library, and screening suggestions

### Known limitations of the alpha

- Windows only. The installer is not signed, so Windows SmartScreen warns before installing.
- Do not open the same library folder from two computers at once (for example on a shared network drive).
- Cloud-synced folders (OneDrive, Google Drive, Dropbox) can damage the library database while SLReader is open; the app warns about them.

## Privacy

- No accounts, no server, no telemetry. Your data stays on your computer.
- AI is optional. Paper text is sent only to the AI provider you have set up and approved.
- API keys are stored in the operating system keychain, never in the library or in exports.
- AI never changes a screening decision. Only you do.

## Trying the alpha

1. Open the [latest successful run on `main`](https://github.com/OjanCuy/SLreader/actions?query=branch%3Amain+is%3Asuccess) and download `SLReader-windows-installer` under "Artifacts" (GitHub sign-in required).
2. Unzip it and run `SLReader_…_x64-setup.exe`. When SmartScreen says "Windows protected your PC", choose "More info", then "Run anyway".
3. Create a library in an empty folder that is not synced to the cloud, and add PDFs.

Each library is the folder you chose: `library.sqlite` plus a `pdfs` folder with copies of your PDFs. The list of libraries and the app settings are in `%APPDATA%\io.github.ojancuy.slreader`. Uninstalling the app does not delete your library folders.

## Tech stack

- [Tauri 2](https://tauri.app/) desktop shell
- Rust core: SQLite, files, keychain, text extraction, local embeddings, AI provider calls
- [Svelte](https://svelte.dev/) user interface with [PDF.js](https://mozilla.github.io/pdf.js/) as the reader

## Building from source

### Prerequisites (Windows 10 or 11)

1. [Node.js](https://nodejs.org/) LTS (includes npm)
2. [Rust](https://www.rust-lang.org/tools/install), installed with `rustup` using the MSVC toolchain
3. [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload
4. [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (already included in most Windows 10 and 11 installations)

See the [Tauri prerequisites guide](https://tauri.app/start/prerequisites/) for details.

### Commands

```bash
npm install            # install UI dependencies
npm run fetch-pdfium   # download PDFium (needed before any Rust build or test)
npm run tauri dev      # run the app in development mode
npm run tauri build    # build the Windows installer
cargo test --manifest-path src-tauri/Cargo.toml   # Rust tests
npm run test           # UI tests
npm run check          # type check the UI
```

`npm run tauri dev` and `npm run tauri build` download PDFium themselves when it is missing. The first Rust build takes several minutes. The installer is written to `src-tauri/target/release/bundle/nsis/`.

### Continuous integration

Every push and pull request runs the checks and builds the Windows installer on [GitHub Actions](https://github.com/OjanCuy/SLreader/actions). To get the installer of a run, open the run and download `SLReader-windows-installer` under "Artifacts" (GitHub sign-in required). These are unsigned development builds, not releases.

### Project layout

- `src/`: Svelte UI. `src/lib/api.ts` is the only file that calls the Rust core.
- `src-tauri/`: Rust core and Tauri configuration.
- `src-tauri/capabilities/`: what the UI is allowed to do. It only calls SLReader's own commands.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

[MIT](LICENSE)

The bundled fonts, [Inter](public/licenses/Inter-OFL.txt) and [Source Serif 4](public/licenses/SourceSerif4-OFL.txt), are licensed under the SIL Open Font License 1.1.

Text is extracted from PDFs with [PDFium](https://pdfium.googlesource.com/pdfium/) (BSD 3-Clause and Apache 2.0), using the Windows build from [pdfium-binaries](https://github.com/bblanchon/pdfium-binaries). Its licenses are installed with the app in the `pdfium/licenses` folder.

PDFs are shown with [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0). Its license and those of its image decoders are included in the app under `pdfjs/`.
