// Runs as a classic script so a Finder-opened file can reach its HTTP preview.
(() => {
  const params = new URLSearchParams(location.search);
  if (!params.has("lang")) params.set("lang", "zh");
  const zh = params.get("lang") === "zh";
  const copy = (en, cn) => (zh ? cn : en);
  const status = document.getElementById("local-status");
  const retry = document.getElementById("local-retry");
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document.getElementById("local-help").textContent = copy(
    "Double-click “打开 TokenFit.command” in the project folder to start the local demo.",
    "在 Finder 里双击项目目录中的「打开 TokenFit.command」，即可启动本地试玩。",
  );
  retry.textContent = copy("Reconnect", "重新连接");
  const destination = (path) => {
    const url = new URL(path, location.href);
    url.search = params.toString();
    url.hash = location.hash;
    return url;
  };
  const online = document.getElementById("local-online");
  online.href = destination(online.href);
  online.textContent = copy("Open online demo", "打开在线版");

  async function connect() {
    retry.disabled = true;
    status.textContent = copy(
      "Connecting to the local demo…",
      "正在连接本机试玩…",
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const options = {
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    };
    try {
      if (location.protocol !== "file:") {
        // A local server opened at the source root can serve the built folder too.
        const built = destination("../.local/pages/assetcheck/index.html");
        const response = await fetch(built, options).catch(() => null);
        if (
          response?.ok &&
          /<html\b[^>]*\bdata-tokenfit-entry="site"/i.test(
            await response.text(),
          )
        ) {
          location.replace(built);
          return;
        }
      }
      async function previewOrigin(port) {
        const host = "http://127.0.0.1:" + port;
        const response = await fetch(host + "/.well-known/tokenfit-preview", {
          ...options,
          method: "HEAD",
        });
        if (
          response.status !== 204 ||
          response.headers.get("X-TokenFit-Preview") !== "1"
        ) {
          throw Error("Different local service");
        }
        return host;
      }
      const origin = await previewOrigin(43918).catch(() =>
        Promise.any([43919, 43920, 43921].map(previewOrigin)),
      );
      location.replace(destination(origin + "/assetcheck/"));
    } catch {
      status.textContent = copy(
        "Start the local preview to open this wallet.",
        "启动本地预览后就能打开这个钱包。",
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
      retry.disabled = false;
    }
  }
  retry.addEventListener("click", connect);
  connect();
})();
