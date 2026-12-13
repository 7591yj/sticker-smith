// Snapshot benchmark for 4441727 on macOS. Run with Node after pnpm build.
// Only the copies in a new temporary directory are instrumented.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");

function measure() {
  if (process.platform !== "darwin") throw Error("This fixture targets macOS.");
  const desktop = path.resolve(__dirname, "../../apps/desktop");
  const electron = require(path.join(desktop, "node_modules/electron"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smith-measure-"));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  try {
    for (const dir of ["dist", "dist-electron"]) {
      fs.cpSync(path.join(desktop, dir), path.join(root, dir), {
        recursive: true,
      });
    }
    fs.symlinkSync(
      path.join(desktop, "node_modules"),
      path.join(root, "node_modules"),
      "dir",
    );
    const assets = path.join(root, "dist/assets");
    const bundle = path.join(
      assets,
      fs.readdirSync(assets).find((f) => /^index-.*\.js$/.test(f)),
    );
    const original = fs.readFileSync(bundle, "utf8");
    const video =
      'component:"video",src:e,draggable:!1,muted:!0,autoPlay:!0,loop:!0,playsInline:!0,preload:"metadata"';
    const library = process.argv.includes("--library");
    const live = library || process.argv.includes("--live");
    if (!live && original.split(video).length !== 2)
      throw Error(
        "Expected the 4441727 video component. Check the build before comparing.",
      );
    const still = original.replace(
      video,
      'component:"img",src:e.replace(/webm$/,"webp"),draggable:!1',
    );
    const sample = path.join(root, "sample.webm");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=512x288:r=30:d=3",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "256k",
      "-crf",
      "30",
      "-pix_fmt",
      "yuva420p",
      sample,
    ]);
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-i",
      sample,
      "-frames:v",
      "1",
      "-vf",
      "scale=144:-1",
      path.join(root, "poster.webp"),
    ]);
    console.log(
      library
        ? "mode,packs,run,first_p50,first_p95,last_p50,last_p95,list_p50,list_p95"
        : "mode,stickers,run,mount_ms,playing,posters_loaded,cpu_seconds_per_3s,renderer_working_set_KiB,video_frame_delta,elements",
    );
    for (let run = 1; run <= Number(process.argv[2] || 3); run++) {
      for (const count of library ? [1, 50, 250] : [12, 60, 120]) {
        for (const mode of library
          ? ["library"]
          : live
            ? ["live"]
            : ["base", "poster"]) {
          fs.writeFileSync(bundle, mode === "poster" ? still : original);
          const output = execFileSync(
            electron,
            [__filename, root, mode, String(count), String(run)],
            { env, encoding: "utf8", timeout: 60000 },
          );
          const line = output.split("\n").find((s) => s.startsWith(mode + ","));
          if (!line) throw Error("Missing measurement");
          console.log(line);
        }
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runFixture() {
  const { app, ipcMain } = require("electron");
  const [root, mode, count, run] = process.argv.slice(2);
  const home = fs.mkdtempSync(path.join(root, "fixture-"));
  os.homedir = () => home;
  app.setPath("userData", home);
  app.dock?.hide();
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, fn) =>
    handle(
      channel,
      channel.startsWith("telegram.")
        ? () => ({
            status: "disconnected",
            authStep: "choose_mode",
            tdlib: {},
            user: {},
          })
        : fn,
    );
  const pack = path.join(
    home,
    "Library/Application Support/StickerSmith/packs/p000",
  );
  fs.mkdirSync(path.join(pack, "webm"), { recursive: true });
  const now = new Date().toISOString();
  const stickers = Array.from({ length: Number(count) }, (_, order) => {
    for (const [name, ext] of [
      ["sample", "webm"],
      ["poster", "webp"],
    ]) {
      fs.copyFileSync(
        path.join(root, name + "." + ext),
        path.join(pack, "webm", order + "." + ext),
      );
    }
    return {
      id: "p000-" + order,
      packId: "p000",
      order,
      relativePath: order + ".webm",
      originalFileName: "Clip " + order + ".mp4",
      emojiList: ["🎉"],
      sizeBytes: fs.statSync(path.join(root, "sample.webm")).size,
      sha256: "a".repeat(64),
      importedAt: now,
      updatedAt: now,
      downloadState: "ready",
    };
  });
  fs.writeFileSync(
    path.join(pack, "pack.json"),
    JSON.stringify(
      {
        schemaVersion: 4,
        id: "p000",
        source: "local",
        name: "Motion tests p000",
        slug: "p000",
        createdAt: now,
        updatedAt: now,
        iconStickerId: null,
        telegramShortName: null,
        stickers,
      },
      null,
      2,
    ),
  );
  if (mode === "library") {
    for (let n = 0; n < Number(count); n++) {
      const id = "p" + String(n).padStart(3, "0");
      const dir = path.join(path.dirname(pack), id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "pack.json"),
        JSON.stringify({
          schemaVersion: 4,
          id,
          slug: id,
          name: id,
          source: "local",
          createdAt: now,
          updatedAt: now,
          iconStickerId: null,
          stickers: Array.from({ length: 60 }, (_, order) => ({
            ...stickers[0],
            id: id + "-" + order,
            packId: id,
            order,
            relativePath: order + ".webm",
            downloadState: "missing",
          })),
        }),
      );
    }
  }
  const start = performance.now();
  app.once("browser-window-created", (_, win) => {
    win.hide();
    win.setContentSize(1280, 800);
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.once("did-finish-load", async () => {
      try {
        if (mode === "library") {
          const result = await wc.executeJavaScript(`(async()=>{
            const {list,get}=window.stickerSmith.packs
            const all=await list()
            if(all.length!==${Number(count)})throw Error("Incomplete fixture")
            const result=[]
            for(const call of [()=>get(all[0].id),()=>get(all.at(-1).id),list]){
              await call()
              const times=[]
              for(let i=0;i<21;i++){
                const start=performance.now()
                await call()
                times.push(performance.now()-start)
              }
              times.sort((a,b)=>a-b)
              result.push(times[10].toFixed(1),times[19].toFixed(1))
            }
            return result
          })()`);
          console.log([mode, count, run, ...result].join(","));
          app.exit(0);
          return;
        }
        const selector = mode === "base" ? "video" : "img";
        await wc.executeJavaScript(
          `new Promise(resolve=>{function check(){if(document.querySelectorAll('${selector}').length>=${Number(count)})resolve(true);else requestAnimationFrame(check)}check()})`,
        );
        const mounted = Math.round(performance.now() - start);
        await wait(1400);
        if (mode === "live") {
          const pending = await wc.executeJavaScript(
            `[...document.images].filter(i=>{const r=i.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&!i.naturalWidth}).length`,
          );
          if (pending)
            console.error(
              `${pending} onscreen images still loading after 1.4 s`,
            );
        }
        const frames =
          "[...document.querySelectorAll('video')].reduce((n,v)=>n+v.getVideoPlaybackQuality().totalVideoFrames,0)";
        const [playing, loaded, elements, initial] = await wc.executeJavaScript(
          `[[...document.querySelectorAll('video')].filter(v=>!v.paused&&v.readyState>2).length,[...document.images].filter(i=>i.naturalWidth>0).length,document.querySelectorAll('*').length,${frames}]`,
        );
        const cpu = (metrics) =>
          metrics.reduce((sum, m) => sum + m.cpu.cumulativeCPUUsage, 0);
        const before = cpu(app.getAppMetrics());
        await wait(3000);
        const after = app.getAppMetrics();
        const memory = after.find((m) => m.type === "Tab").memory
          .workingSetSize;
        const delta = (await wc.executeJavaScript(frames)) - initial;
        console.log(
          [
            mode,
            count,
            run,
            mounted,
            playing,
            loaded,
            (cpu(after) - before).toFixed(6),
            memory,
            delta,
            elements,
          ].join(","),
        );
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require(path.join(root, "dist-electron/index.js"));
}

if (process.versions.electron) runFixture();
else measure();
