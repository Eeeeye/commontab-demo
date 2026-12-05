// Native dialog owns focus, Escape, and the close button. The grip adds direct
// manipulation on narrow screens, without intercepting scrolling on the form.
export function enableSheetDrag(dialog, grip) {
  const narrow = matchMedia("(max-width: 40rem)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let offset = 0;
  let frame = 0;
  let drag = null;

  function place(y) {
    offset = Math.max(0, y);
    dialog.style.transform = offset ? "translateY(" + offset + "px)" : "";
  }
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    drag = null;
    place(0);
  }
  function settle(dismiss, velocity) {
    const target = dismiss ? dialog.getBoundingClientRect().height + 1 : 0;
    const initial = offset - target;
    const start = performance.now();
    const damping = 24;
    function finish() {
      if (dismiss && dialog.open) dialog.close();
      reset();
    }
    if (reducedMotion.matches || Math.abs(initial) < 1) return finish();
    // The spring starts from the current position and release velocity, so
    // picking the sheet up again during its return never jumps to an endpoint.
    function tick(now) {
      const t = (now - start) / 1000;
      const remaining =
        (initial + (velocity + damping * initial) * t) * Math.exp(-damping * t);
      if (Math.abs(remaining) < 0.45 || t > 0.55) return finish();
      place(Math.min(target || Infinity, target + remaining));
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }
  grip.addEventListener("pointerdown", (event) => {
    if (
      !dialog.open ||
      !narrow.matches ||
      drag ||
      !event.isPrimary ||
      event.button !== 0
    )
      return;
    cancelAnimationFrame(frame);
    const point = { y: event.clientY, time: event.timeStamp };
    drag = { id: event.pointerId, origin: point.y, offset, samples: [point] };
    grip.setPointerCapture(event.pointerId);
  });
  function track(event) {
    const point = { y: event.clientY, time: event.timeStamp };
    drag.samples = drag.samples.filter(
      (sample) => point.time - sample.time <= 100,
    );
    drag.samples.push(point);
    place(drag.offset + point.y - drag.origin);
  }
  grip.addEventListener("pointermove", (event) => {
    if (drag?.id === event.pointerId) track(event);
  });
  grip.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    track(event);
    const first = drag.samples[0];
    const speed = Math.max(
      -2400,
      Math.min(
        2400,
        ((event.clientY - first.y) * 1000) /
          Math.max(1, event.timeStamp - first.time),
      ),
    );
    const moved = Math.abs(event.clientY - drag.origin) > 7;
    const dismiss = moved && offset + speed * 0.15 > dialog.offsetHeight * 0.38;
    drag = null;
    settle(dismiss, speed);
  });
  function cancelDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    settle(false, 0);
  }
  grip.addEventListener("pointercancel", cancelDrag);
  grip.addEventListener("lostpointercapture", cancelDrag);
  dialog.addEventListener("close", reset);
  narrow.addEventListener("change", reset);
}
