const form = document.querySelector("form"),
  board = document.querySelector("section"),
  statusLine = document.querySelector("p"),
  leave = document.querySelector("#leave");
let socket, timer;
function closeBoard() {
  clearTimeout(timer);
  socket?.close();
  socket = undefined;
  window.dispatchEvent(new Event("board:clear"));
  board.replaceChildren();
  statusLine.textContent = "展示已结束，请重新授权。";
  form.hidden = false;
  leave.hidden = true;
}
function guard() {
  clearTimeout(timer);
  timer = setTimeout(closeBoard, 130000);
}
form.onsubmit = (e) => {
  e.preventDefault();
  const input = form.querySelector("input");
  form.hidden = true;
  leave.hidden = false;
  statusLine.textContent = "正在验证…";
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss:" : "ws:") +
      "//" +
      location.host +
      "/stream",
  );
  const current = socket;
  current.onopen = () => {
    if (socket === current) {
      current.send(input.value);
      input.value = "";
    }
  };
  current.onmessage = (event) => {
    if (socket !== current) return;
    guard();
    const { rows } = JSON.parse(event.data);
    statusLine.textContent = rows.length
      ? "在线 " +
        rows.filter((x) => x.online).length +
        " / " +
        rows.length +
        "　更新于 " +
        new Date().toLocaleTimeString()
      : "暂无可展示的主机";
    board.replaceChildren(
      ...rows.map((row, i) => {
        const card = document.createElement("article"),
          title = document.createElement("b");
        card.dataset.state =
          row.online == null ? "unknown" : row.online ? "up" : "down";
        title.textContent =
          "主机 " +
          String(i + 1).padStart(2, "0") +
          "　" +
          (row.online == null ? "等待采集" : row.online ? "在线" : "离线");
        const pct = (n) => (n == null ? "—" : n + "%");
        card.append(
          title,
          "CPU " +
            pct(row.cpu) +
            "　内存 " +
            pct(row.memory) +
            "　磁盘 " +
            pct(row.disk),
        );
        return card;
      }),
    );
    window.dispatchEvent(new Event("board:update"));
  };
  current.onclose = () => {
    if (socket === current) closeBoard();
  };
  guard();
};
leave.onclick = closeBoard;
window.addEventListener("pagehide", closeBoard);
