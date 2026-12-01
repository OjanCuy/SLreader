// Success metric "Kecepatan membuka paper" (PRD Section 9, T-53): seconds from
// clicking a paper until its last read page is on screen, for PDFs up to 50 MB.
//
// It measures the real app. Build it with its own app data folder, so your own
// libraries are never touched, then run this script (PowerShell, project root):
//
//   '{"identifier":"io.github.ojancuy.slreader.bench"}' | Set-Content -Encoding ascii "$env:TEMP\bench.json"
//   npm run tauri build -- --no-bundle --config "$env:TEMP\bench.json"
//   node scripts/measure-open-speed.mjs
//
// Build again without --config afterwards: slreader.exe still uses the bench folder.
//
// Options:
//   --exe <path>   the bench build (default src-tauri/target/release/slreader.exe)
//   --pdf <path>   also measure a copy of this PDF (repeatable); only its size is printed
//   --runs <n>     clicks per paper while the app is running (default 10)
//   --starts <n>   first clicks per paper after a fresh start (default 3)
//
// The script clicks through the web view's debugging port, which is only open while
// it runs, on this computer. Close SLReader first.

import { spawn } from "node:child_process";
import { randomFillSync } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";

const BENCH_IDENTIFIER = "io.github.ojancuy.slreader.bench";
const LIBRARY_NAME = "T-53 speed test";
const PORT = 9333;
const MB = 1024 * 1024;

const root = new URL("../", import.meta.url);
const { values: options } = parseArgs({
  options: {
    exe: { type: "string" },
    pdf: { type: "string", multiple: true, default: [] },
    runs: { type: "string", default: "10" },
    starts: { type: "string", default: "3" },
  },
});

// ---- Test PDFs ----

/** A valid PDF with lines of text on every page and, optionally, a picture of noise. */
function makePdf(pages, imageBytes = 0) {
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data, "latin1");
    chunks.push(buffer);
    length += buffer.length;
  };
  const object = (id, body, stream) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${body}\n`);
    if (stream) {
      push("stream\n");
      push(stream);
      push("\nendstream\n");
    }
    push("endobj\n");
  };

  push("%PDF-1.7\n");
  const ids = Array.from({ length: pages }, (_, i) => 4 + i * 3);
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages} /Kids [${ids.map((id) => `${id} 0 R`).join(" ")}] >>`);
  object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  // Noise does not compress, so the file gets about this many bytes per picture.
  const side = Math.floor(Math.sqrt(imageBytes / 3));
  ids.forEach((id, index) => {
    const lines = Array.from(
      { length: 50 },
      (_, line) => `(Page ${index + 1}, line ${line + 1}: the quick brown fox jumps over the lazy dog.) Tj 0 -14 Td`,
    ).join("\n");
    const picture = side > 0 ? "q 400 0 0 400 100 60 cm /Im Do Q\n" : "";
    const content = Buffer.from(`${picture}BT /F 11 Tf 60 780 Td\n${lines}\nET`, "latin1");
    const images = side > 0 ? ` /XObject << /Im ${id + 2} 0 R >>` : "";
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${id + 1} 0 R ` +
        `/Resources << /Font << /F 3 0 R >>${images} >> >>`,
    );
    object(id + 1, `<< /Length ${content.length} >>`, content);
    if (side > 0) {
      const data = deflateSync(randomFillSync(Buffer.alloc(side * side * 3)), { level: 1 });
      object(
        id + 2,
        `<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>`,
        data,
      );
    }
  });

  const xref = length;
  const size = offsets.length;
  push(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let id = 1; id < size; id++) {
    // Without pictures their numbers stay unused.
    push(offsets[id] === undefined ? "0000000000 00000 f \n" : `${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

// ---- A library and an app database of their own ----

function migrate(db, kind, files, applicationId) {
  for (const file of files) {
    db.exec(readFileSync(new URL(`src-tauri/src/db/migrations/${kind}/${file}`, root), "utf8"));
  }
  db.exec(`PRAGMA user_version = ${files.length}; PRAGMA application_id = ${applicationId}`);
}

function seed(folder) {
  mkdirSync(join(folder, "pdfs"));
  const sources = [
    { label: "text, 12 pages", data: () => makePdf(12) },
    { label: "text, 300 pages", data: () => makePdf(300) },
    { label: "pictures, 10 pages", data: () => makePdf(10, 0.5 * MB) },
    { label: "pictures, 20 pages", data: () => makePdf(20, 1 * MB) },
    { label: "pictures, 25 pages", data: () => makePdf(25, 1.96 * MB) },
    ...options.pdf.map((path, index) => ({ label: `own PDF ${index + 1}`, path })),
  ];

  const library = new DatabaseSync(join(folder, "library.sqlite"));
  migrate(library, "library", ["001_initial.sql", "002_highlight_categories.sql"], 0x534c524c);
  library.prepare("INSERT INTO library (name) VALUES (?)").run(LIBRARY_NAME);
  const insert = library.prepare(
    "INSERT INTO paper (title, file_path, last_page, text_status) VALUES (?, ?, ?, 'text_ready')",
  );

  const papers = sources.map((source, index) => {
    const key = `bench-${String(index + 1).padStart(2, "0")}`;
    const file = join(folder, "pdfs", `${key}.pdf`);
    if (source.path) copyFileSync(source.path, file);
    else writeFileSync(file, source.data());
    const bytes = statSync(file).size;
    if (bytes > 50 * MB) throw new Error(`${source.label} is larger than 50 MB`);
    // The page count of an own PDF is unknown here; page 2 exists in nearly every article.
    const pages = Number(source.label.match(/(\d+) pages/)?.[1] ?? 3);
    const lastPage = Math.ceil(pages / 2);
    insert.run(key, `pdfs/${key}.pdf`, lastPage);
    return { key, label: source.label, bytes, lastPage };
  });
  library.close();
  return papers;
}

function register(folder) {
  const data = join(process.env.APPDATA, BENCH_IDENTIFIER);
  // Only ever the bench folder: it is emptied here.
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const app = new DatabaseSync(join(data, "app.sqlite"));
  migrate(app, "app", ["001_initial.sql"], 0x534c5241);
  app.prepare("INSERT INTO library_registry (folder_path) VALUES (?)").run(folder);
  app.close();
}

// ---- The running app ----

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, check, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check().catch(() => null);
    if (result) return result;
    await pause(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function start(exe) {
  const app = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      // A covered window must not slow down the page's timers and animation frames.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        `--remote-debugging-port=${PORT} --disable-backgrounding-occluded-windows ` +
        "--disable-renderer-backgrounding --disable-background-timer-throttling",
    },
  });
  try {
    const target = await until("the app window", async () => {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      return targets.find((t) => t.type === "page" && t.url.includes("tauri.localhost"));
    });
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error("The debugging connection failed"));
    });
    const waiting = new Map();
    let last = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    };
    const run = async (expression) => {
      const id = ++last;
      const reply = new Promise((done) => waiting.set(id, done));
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
      const { result, error } = await reply;
      if (error || result.exceptionDetails) {
        throw new Error(error?.message ?? result.exceptionDetails.exception?.description);
      }
      return result.result.value;
    };
    const stop = async () => {
      socket.close();
      const closed = new Promise((done) => app.once("exit", done));
      app.kill();
      await closed;
      await pause(1000);
    };
    // A build without --config shows your own libraries, not this one: stop then.
    await until("the bench library (was the app built with --config?)", () =>
      run(`(() => {
        const card = [...document.querySelectorAll("button.details")]
          .find((button) => button.textContent.includes(${JSON.stringify(LIBRARY_NAME)}));
        card?.click();
        return Boolean(card);
      })()`),
    );
    await until("the paper list", () => run(`Boolean(document.querySelector('button[aria-label*="bench-01"]'))`));
    await pause(1000);
    return { run, stop };
  } catch (failure) {
    app.kill();
    throw failure;
  }
}

/**
 * Runs inside the app: clicks the paper and returns the milliseconds until a newly
 * drawn canvas of its last read page is in view, plus two frames to paint it.
 */
function openInPage(key, page) {
  return new Promise((done, fail) => {
    const button = document.querySelector(`button[aria-label*="${key}"]`);
    const old = new Set(document.querySelectorAll("canvas"));
    const shown = () => {
      const canvas = document.querySelector(`[data-page="${page}"] canvas`);
      if (!canvas || old.has(canvas)) return false;
      const box = canvas.getBoundingClientRect();
      return box.height > 0 && box.top < window.innerHeight && box.bottom > 0;
    };
    const started = performance.now();
    const check = () => {
      if (shown()) {
        requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - started)));
      } else if (performance.now() - started > 60000) {
        fail(new Error(`Page ${page} of ${key} was not shown within 60 s`));
      } else {
        requestAnimationFrame(check);
      }
    };
    button.click();
    requestAnimationFrame(check);
  });
}

const open = (app, paper) => app.run(`(${openInPage})(${JSON.stringify(paper.key)}, ${paper.lastPage})`);

// ---- Measuring ----

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const seconds = (ms) => (ms / 1000).toFixed(2);

async function main() {
  const exe = resolve(options.exe ?? fileURLToPath(new URL("src-tauri/target/release/slreader.exe", root)));
  if (!existsSync(exe)) throw new Error(`${exe} does not exist; build the bench app first`);
  const runs = Number(options.runs);
  const starts = Number(options.starts);
  if (!(runs >= 1 && starts >= 1)) throw new Error("--runs and --starts must be 1 or more");

  const folder = mkdtempSync(join(tmpdir(), "slreader-bench-"));
  try {
    console.log("Making the test library…");
    const papers = seed(folder);
    register(folder);
    const first = papers.map(() => []);
    const running = papers.map(() => []);

    for (let round = 0; round < starts; round++) {
      for (const [index, paper] of papers.entries()) {
        const app = await start(exe);
        try {
          first[index].push(await open(app, paper));
        } finally {
          await app.stop();
        }
        process.stdout.write(".");
      }
    }

    const app = await start(exe);
    try {
      // Not counted: the first click was measured above.
      await open(app, papers.at(-1));
      for (let round = 0; round < runs; round++) {
        for (const [index, paper] of papers.entries()) {
          await pause(600);
          running[index].push(await open(app, paper));
        }
        process.stdout.write(".");
      }
    } finally {
      await app.stop();
    }

    console.log(`\n\n${cpus()[0].model.trim()}, ${Math.round(totalmem() / 1024 ** 3)} GB RAM, Windows ${release()}`);
    console.log(`Seconds from click to last read page. First click after start: ${starts}x; while running: ${runs}x.\n`);
    console.log("| PDF | Size (MB) | Page | First: median | First: max | Running: median | Running: max |");
    console.log("| --- | --- | --- | --- | --- | --- | --- |");
    papers.forEach((paper, index) => {
      const cells = [first[index], running[index]].flatMap((list) => [seconds(median(list)), seconds(Math.max(...list))]);
      console.log(`| ${paper.label} | ${(paper.bytes / MB).toFixed(2)} | ${paper.lastPage} | ${cells.join(" | ")} |`);
    });
    console.log(
      `\nAll clicks while running: median ${seconds(median(running.flat()))}, max ${seconds(Math.max(...running.flat()))}`,
    );
    console.log(`All first clicks: median ${seconds(median(first.flat()))}, max ${seconds(Math.max(...first.flat()))}`);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    rmSync(join(process.env.APPDATA, BENCH_IDENTIFIER), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().catch((failure) => {
  console.error(failure.message);
  process.exitCode = 1;
});
