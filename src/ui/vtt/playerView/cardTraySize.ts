// Only the viewport resizes. Cards keep their printed width in every filter.
export function cardTraySize(count: number, free: number, preferred?: number) {
  const cardWidth = 62;
  const gap = 3;
  const max = Math.min(Math.max(225, 45 + count * (cardWidth + gap) - gap), free - 24);
  const min = Math.min(max, 225);
  const auto = Math.min(max, 780);
  const width = Math.min(max, Math.max(min, preferred ?? auto));
  return { min, max, width, cardWidth, gap };
}
