// Only an anonymous projection is available here, never the console client.
const byId = (id) => document.getElementById(id);
const form = document.querySelector("form"),
  board = document.querySelector("section"),
  statusLine = document.querySelector("p"),
  leave = byId("leave");
const root = document.documentElement;
let socket,
  timer,
  state = "idle",
  snapshot,
  language = false;
root.dataset.theme = matchMedia("(prefers-color-scheme:dark)").matches
  ? "dark"
  : "light";
function text(zh, en) {
  return language ? en : zh;
}
function node(tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
}
function render() {
  const labels = {
    caption: text("只读状态屏", "Read-only status"),
    prompt: text("展示授权码", "Display access code"),
    notice: text(
      "请使用独立展示授权，访问码仅在本次连接中使用。",
      "Use a dedicated display code for this connection only.",
    ),
    lang: text("EN", "中文"),
    widget: text("打开桌面小组件", "Open widget"),
    leave: text("退出展示", "Sign out"),
    submit: text("查看状态", "View status"),
  };
  for (const [key, label] of Object.entries(labels))
    byId(key).textContent = label;
  root.lang = language ? "en" : "zh-CN";
  const accent = byId("accent");
  accent.setAttribute("aria-label", text("主题", "Theme"));
  byId("theme").setAttribute(
    "aria-label",
    text("切换明暗模式", "Toggle dark mode"),
  );
  const accents = {
    cobalt: text("精密钴蓝", "Cobalt"),
    alpine: text("松林冷翠", "Alpine"),
    titanium: text("钛黑极简", "Titanium"),
    amber: text("示波琥珀", "Amber"),
  };
  for (const option of accent.options)
    option.textContent = accents[option.value];
  if (!snapshot) {
    statusLine.textContent =
      state === "closed"
        ? text("展示已结束，请重新授权。", "Access ended. Sign in again.")
        : state === "checking"
          ? text("正在验证…", "Checking access…")
          : "";
    return;
  }
  const { rows, at } = snapshot;
  statusLine.textContent = rows.length
    ? text("在线 ", "Online ") +
      rows.filter((r) => r.online).length +
      " / " +
      rows.length +
      "　" +
      text("更新于 ", "Updated ") +
      at
    : text("暂无可展示的主机", "No visible hosts");
  const cards = rows.map((row, i) => {
    const card = document.createElement("article");
    const heading = node(
      "b",
      text("主机 ", "Host ") + String(i + 1).padStart(2, "0"),
    );
    const name =
      row.online == null
        ? text("等待采集", "Waiting")
        : row.online
          ? text("在线", "Online")
          : text("离线", "Offline");
    heading.append(node("span", name));
    card.dataset.state =
      row.online == null ? "unknown" : row.online ? "up" : "down";
    const numbers = document.createElement("dl");
    for (const [k, label] of [
      ["cpu", "CPU"],
      ["memory", text("内存", "RAM")],
      ["disk", text("磁盘", "Disk")],
    ]) {
      const item = document.createElement("div");
      item.append(
        node("dt", label),
        node("dd", row[k] == null ? "—" : row[k] + "%"),
      );
      if (Number.isFinite(row[k])) {
        const gauge = document.createElement("progress");
        gauge.setAttribute("aria-label", label);
        gauge.max = 100;
        gauge.value = row[k];
        item.append(gauge);
      }
      numbers.append(item);
    }
    card.append(heading, numbers);
    return card;
  });
  board.replaceChildren(...cards);
  window.dispatchEvent(new Event("board:update"));
}
function closeBoard() {
  clearTimeout(timer);
  snapshot = undefined;
  board.replaceChildren();
  window.dispatchEvent(new Event("board:clear"));
  const old = socket;
  socket = undefined;
  old?.close();
  form.reset();
  form.hidden = false;
  leave.hidden = true;
  state = "closed";
  render();
}
form.onsubmit = (e) => {
  e.preventDefault();
  const input = form.querySelector("input");
  form.hidden = true;
  leave.hidden = false;
  state = "checking";
  render();
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss:" : "ws:") +
      "//" +
      location.host +
      "/stream",
  );
  const current = socket;
  timer = setTimeout(closeBoard, 16000);
  current.onopen = () => {
    if (socket === current) {
      current.send(input.value);
      input.value = "";
    }
  };
  current.onmessage = (e) => {
    if (socket !== current) return;
    clearTimeout(timer);
    timer = setTimeout(closeBoard, 130000);
    let rows;
    try {
      ({ rows } = JSON.parse(e.data));
      if (
        !Array.isArray(rows) ||
        !rows.every(
          (row) =>
            row &&
            Object.keys(row).length === 4 &&
            (typeof row.online === "boolean" || row.online === null) &&
            ["cpu", "memory", "disk"].every(
              (k) =>
                row[k] === null ||
                (Number.isFinite(row[k]) && row[k] >= 0 && row[k] <= 100),
            ),
        )
      )
        throw Error();
    } catch {
      closeBoard();
      return;
    }
    snapshot = {
      rows,
      at: new Date().toLocaleTimeString([], { hour12: false }),
    };
    render();
  };
  current.onclose = () => {
    if (socket === current) closeBoard();
  };
};
leave.onclick = closeBoard;
byId("theme").onclick = () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  render();
};
byId("lang").onclick = () => {
  language = !language;
  render();
};
byId("accent").onchange = (e) => {
  root.dataset.accent = e.target.value;
  render();
};
window.addEventListener("pagehide", closeBoard);
render();
