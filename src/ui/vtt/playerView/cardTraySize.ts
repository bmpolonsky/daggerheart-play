// The handle lives outside the strip. Keep the ordinary, unresized layout as
// the lower bound for each card, even when the player narrows the window.
export function cardTraySize(count: number, free: number, preferred?: number) {
  const max = Math.min(Math.max(225, 45 + count * 68), free - 24);
  const min = Math.min(max, 225);
  const auto = Math.min(max, 780);
  const width = Math.min(max, Math.max(min, preferred ?? auto));
  // Floor to a layout pixel so fractional flex rounding cannot create a scrollbar.
  const cardMin = Math.max(26, Math.min(62, Math.floor(64 * (auto - 45) / Math.max(1, count)) / 64));
  return { min, max, width, cardMin };
}
