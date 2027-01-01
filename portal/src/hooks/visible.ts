// One shot. The caller schedules another read only after the previous one settled.
export function whenVisible(run: () => void, delay: number) {
  let timer = 0;
  function stop() {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", visibility);
  }
  function fire() {
    if (!document.hidden) {
      stop();
      run();
    }
  }
  function visibility() {
    clearTimeout(timer);
    if (!document.hidden) fire();
  }
  document.addEventListener("visibilitychange", visibility);
  if (!document.hidden) timer = window.setTimeout(fire, delay);
  return stop;
}
