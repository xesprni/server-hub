// This window mirrors one authenticated board. No credentials, requests or
// restoration state are copied into the desktop view.
let view;
const launch = document.querySelector("#widget");
function dismiss() {
  view?.close();
  view = undefined;
  launch.hidden = true;
}
function render() {
  launch.hidden = false;
  if (!view || view.closed) return;
  const body = view.document.body;
  const status = document.querySelector('[role="status"]').cloneNode(true);
  const cards = document.querySelector("section").cloneNode(true);
  const summary = document.createElement("h1");
  summary.textContent = "Server Hub";
  body.replaceChildren(summary, status, cards);
}
launch.onclick = async () => {
  if (view && !view.closed) {
    view.focus();
    return;
  }
  try {
    view = window.documentPictureInPicture
      ? await window.documentPictureInPicture.requestWindow({
          width: 360,
          height: 470,
        })
      : window.open("", "_blank", "popup,width=360,height=470");
    if (!view) throw Error();
    if (launch.hidden) {
      dismiss();
      return;
    }
    const doc = view.document;
    doc.title = "Server Hub";
    const style = doc.createElement("link");
    style.rel = "stylesheet";
    style.href = location.origin + "/board.css";
    doc.head.append(style);
    doc.body.className = "widget";
    render();
  } catch {
    launch.textContent = "请允许小窗后重试";
  }
};
window.addEventListener("board:update", render);
window.addEventListener("board:clear", dismiss);
