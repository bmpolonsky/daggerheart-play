export interface TokenLabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TokenLabelGeometry {
  id: string;
  token: TokenLabelRect;
  label: TokenLabelRect;
  priority: boolean;
  active?: boolean;
  highlighted?: boolean;
}

function intersects(a: TokenLabelRect, b: TokenLabelRect, gap = 3): boolean {
  return a.left < b.right + gap && a.right + gap > b.left &&
    a.top < b.bottom + gap && a.bottom + gap > b.top;
}

/** Keep non-overlapping labels; avatars always outrank labels and heroes outrank NPCs. */
export function overlappingTokenLabels(geometry: TokenLabelGeometry[]): Set<string> {
  const hidden = new Set<string>();
  const accepted: TokenLabelRect[] = [];
  const candidates = [...geometry].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || Number(Boolean(b.highlighted)) - Number(Boolean(a.highlighted)) || Number(b.priority) - Number(a.priority));
  for (const item of candidates) {
    if (!item.active && (geometry.some(other => other.id !== item.id && intersects(item.label, other.token)) ||
        accepted.some(label => intersects(item.label, label)))) {
      hidden.add(item.id);
    } else {
      accepted.push(item.label);
    }
  }
  return hidden;
}
