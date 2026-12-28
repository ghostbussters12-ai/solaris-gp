/**
 * Standard Gamepad API poller (Xbox / DualSense / generic controllers)
 * with analog steering deadzone, edge-triggered action buttons, and dual-motor rumble.
 */
const prevButtons = new Map();

function applyDeadzone(v, dz = 0.14) {
  if (Math.abs(v) < dz) return 0;
  return ((Math.abs(v) - dz) / (1 - dz)) * Math.sign(v);
}

export function pollGamepad(index = 0) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = pads?.[index];
  if (!gp || !gp.connected) return null;

  const prev = prevButtons.get(index) || {};
  const pressed = (i) => Boolean(gp.buttons[i]?.pressed);
  const justPressed = (i) => pressed(i) && !prev[i];

  const steer = applyDeadzone(gp.axes[0] || 0, 0.14);
  const throttle = gp.buttons[7]?.value > 0.05 ? gp.buttons[7].value : pressed(12) ? 1 : 0;
  const brake = gp.buttons[6]?.value > 0.05 ? gp.buttons[6].value : pressed(13) ? 1 : 0;

  const res = {
    connected: true,
    steer,
    throttle,
    brake,
    drift: pressed(0) || pressed(4),      // A / Cross or LB
    nitro: pressed(1) || pressed(2),      // B / Circle or X / Square
    camPressed: justPressed(3),           // Y / Triangle
    repairPressed: justPressed(5),        // RB / R1
    pausePressed: justPressed(9),         // Start / Options
  };

  const next = {};
  for (let i = 0; i < Math.min(16, gp.buttons.length); i++) next[i] = pressed(i);
  prevButtons.set(index, next);
  return res;
}

export function rumbleGamepad(index = 0, strong = 0.5, weak = 0.35, durationMs = 140) {
  try {
    const gp = navigator.getGamepads?.()?.[index];
    if (!gp?.vibrationActuator?.playEffect) return;
    gp.vibrationActuator.playEffect('dual-rumble', {
      startDelay: 0,
      duration: Math.max(40, Math.min(400, durationMs)),
      strongMagnitude: Math.max(0, Math.min(1, strong)),
      weakMagnitude: Math.max(0, Math.min(1, weak)),
    }).catch(() => {});
  } catch {
    // Ignore unsupported vibration API
  }
}
