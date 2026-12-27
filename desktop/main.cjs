const { app, BrowserWindow, Menu, session, nativeTheme } = require("electron");
const path = require("node:path");
const { setup } = require("./host.cjs");

const entry = path.join(__dirname, "..", "dist", "index.html");
// This release owns a separate Chromium profile, database, and instance lock.
// Never discover or upgrade an older installation's live store in place.
app.setName("Drost Studio 0.7");
const profile =
  app.commandLine.getSwitchValue("user-data-dir") ||
  path.join(app.getPath("appData"), "Drost Studio 0.7");
if (!path.isAbsolute(profile))
  throw Error("Studio needs an absolute profile directory.");
require("node:fs").mkdirSync(profile, { recursive: true, mode: 0o700 });
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.enableSandbox();
const mac = process.platform === "darwin";

function display() {
  const win = new BrowserWindow({
    title: "Drost Studio",
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 520,
    show: false,
    backgroundColor: "#0b0b0d",
    ...(mac
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 19 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      partition: "persist:studio-07",
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  try {
    setup(win, entry);
  } catch (err) {
    require("electron").dialog.showErrorBox(
      "Could not open Studio workspace",
      String(err.message).slice(0, 400) +
        "\nStudio has not reset your workspace. Check the profile and available disk space before trying again.",
    );
    win.destroy();
    app.quit();
    return;
  }
  win.loadFile(entry, {
    query: { chrome: mac ? "mac" : "system" },
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    app.on("second-instance", () => {
      const w = BrowserWindow.getAllWindows()[0];
      if (w) {
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      }
    });
    nativeTheme.themeSource = "system";
    const isolated = session.fromPartition("persist:studio-07");
    isolated.setPermissionRequestHandler((_wc, _permission, reply) =>
      reply(false),
    );
    isolated.setPermissionCheckHandler(() => false);
    isolated.webRequest.onBeforeRequest(({ url }, respond) =>
      respond({ cancel: !url.startsWith("file:") }),
    );
    isolated.on("will-download", (e) => e.preventDefault());

    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(mac ? [{ role: "appMenu" }] : []),
        { role: "editMenu" },
        {
          label: "View",
          submenu: [
            { role: "reload" },
            { type: "separator" },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { role: "togglefullscreen" },
          ],
        },
        { role: "windowMenu" },
      ]),
    );
    display();
    app.on("activate", () => {
      if (!BrowserWindow.getAllWindows().length) display();
    });
  });

app.on("window-all-closed", () => app.quit());
