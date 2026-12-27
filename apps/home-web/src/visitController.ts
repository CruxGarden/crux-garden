// Scope controller input to the call window. Require a neutral reading
// after focus changes or a new controller. Holding Select across a change
// of controls must never decline a call, switch media or hang up.
export function watchController(
  screen: Window,
  move: (
    step: number,
    key: 'ArrowUp' | 'ArrowLeft' | 'ArrowDown' | 'ArrowRight',
  ) => void,
  select: () => void,
  back: () => void,
) {
  const doc = screen.document;
  let armed = false;
  let frame: number;
  const reset = () => {
    armed = false;
  };
  function read() {
    frame = screen.requestAnimationFrame(read);
    if (doc.hidden || !doc.hasFocus()) return reset();
    let pads: (Gamepad | null)[];
    try {
      pads = screen.navigator.getGamepads();
    } catch {
      screen.cancelAnimationFrame(frame);
      return;
    }
    const pad = pads.find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) return reset();
    const pressed = [0, 1, 12, 13, 14, 15].filter(
      (index) => pad.buttons[index]?.pressed,
    );
    const ready = armed;
    armed = pressed.length === 0;
    if (!ready || pressed.length !== 1) return;
    switch (pressed[0]) {
      case 0:
        return select();
      case 1:
        return back();
      case 12:
        return move(-1, 'ArrowUp');
      case 14:
        return move(-1, 'ArrowLeft');
      case 13:
        return move(1, 'ArrowDown');
      case 15:
        return move(1, 'ArrowRight');
    }
  }
  doc.addEventListener('visibilitychange', reset);
  screen.addEventListener('blur', reset);
  screen.addEventListener('gamepadconnected', reset);
  screen.addEventListener('gamepaddisconnected', reset);
  frame = screen.requestAnimationFrame(read);
  return () => {
    if (screen.closed) return;
    screen.cancelAnimationFrame(frame);
    doc.removeEventListener('visibilitychange', reset);
    screen.removeEventListener('blur', reset);
    screen.removeEventListener('gamepadconnected', reset);
    screen.removeEventListener('gamepaddisconnected', reset);
  };
}
