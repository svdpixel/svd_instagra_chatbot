// A small JSON file for what should survive a restart: paused chats and when each customer last wrote.
// Used only when DATA_DIR is set (on Railway: a volume). Without it everything stays in memory.
import fs from "node:fs";
import path from "node:path";

export function createStore({ dataDir, log = console }) {
  const file = dataDir ? path.join(dataDir, "state.json") : "";
  let data = {};
  if (file) {
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") log.warn(`[store] could not read ${file}: ${e.message}`);
    }
  }

  let timer;
  // Writes at most once a second, to a temporary file first so a crash can't leave half a file.
  function save() {
    if (!file || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch (e) {
        log.warn(`[store] could not save ${file}: ${e.message}`);
      }
    }, 1000);
    timer.unref?.();
  }

  return { data, save, persistent: Boolean(file) };
}
