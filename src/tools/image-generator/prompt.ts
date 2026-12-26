/** Direct image prompts: no LLM rewriting or lore preprocessing. */
export const imageStyles = {
  realistic: { label: 'Реализм', text: 'High-end realistic digital painting, sharp natural textures, rich natural colors, realistic materials and soft ambient lighting.' },
  oldschool: { label: 'Олдскул', text: 'Old School Revival style, sepia parchment, black ink line art, cross-hatching and hand-drawn vintage aesthetic.' },
  grimdark: { label: 'Гримдарк', text: 'Grimdark dark fantasy, restrained desaturated palette, gritty textures and an oppressive atmosphere.' },
  blueprint: { label: 'Чертёж', text: 'Architectural blueprint, clean schematic lines, crisp high contrast and minimalist details.' },
  watercolor: { label: 'Акварель', text: 'Artistic watercolor on textured paper, soft brush strokes, bleeding pigment, dreamy atmospheric edges.' },
  oilpainting: { label: 'Масло', text: 'Classic 1980s fantasy oil painting, rich texture, visible brushstrokes, earthy colors and heroic atmosphere.' },
  comic: { label: 'Комикс', text: 'American graphic novel style, expressive ink outlines, cel shading, halftone patterns and vibrant colors.' },
  anime: { label: 'Аниме', text: 'Modern anime art, clean thin lines, distinct colors, soft cel shading and detailed backgrounds.' },
  pixelart: { label: 'Пиксель-арт', text: '16-bit retro RPG pixel art, distinct pixels, limited palette and dithering.' },
  cyberpunk: { label: 'Киберпанк', text: 'Cyberpunk synthwave, neon pink/cyan/purple accents, futuristic materials and dark rainy atmosphere.' },
  modern: { label: 'Современное фэнтези', text: 'Modern high-fantasy RPG digital painting, highly detailed, polished materials and localized magical effects.' },
  gothic: { label: 'Готика', text: 'Gothic dark fantasy, strong ink shadows, angular forms, rough thick lines, muted colors and medieval woodcut influence.' },
  isometric: { label: 'Ретро CRPG', text: 'Classic pre-rendered CRPG background aesthetic, nostalgic detailed textures and baked soft lighting.' },
  sketch: { label: 'Карандаш', text: 'Graphite pencil sketch on textured paper, loose lines, hatching and a field-journal aesthetic.' },
  noir: { label: 'Нуар', text: 'Film noir graphic art, monochrome high contrast with occasional localized color accents, expressive ink.' },
  claymation: { label: 'Пластилин', text: 'Handcrafted clay miniature textures, tactile surfaces, rounded shapes and gentle studio lighting.' },
  concept: { label: 'Концепт-арт', text: 'Semi-realistic production concept art, clear silhouettes, loose painterly brushwork, mixed edges, earthy palette with vivid localized accents, matte finish.' }
} as const;

export type ImageStyle = keyof typeof imageStyles;
export type ImageMode = 'battlemap' | 'location' | 'character';
export type ImageSize = '1536x1024' | '1024x1024' | '1024x1536';
export type ImageQuality = 'low' | 'medium' | 'high';
export type ImageModel = 'gpt-image-2.5-flare' | 'gpt-image-2.5-sunburst' | 'gpt-image-2.6-flare' | 'gpt-image-2.6-sunburst';
export interface ImagePromptInput {
  mode: ImageMode;
  style: ImageStyle;
  description: string;
  hasSketch: boolean;
}

const modeInstructions: Record<ImageMode, { role: string; viewpoint: string; sketch: string }> = {
  battlemap: {
    role: 'Design a playable tabletop RPG battlemap, not a landscape illustration.',
    viewpoint: 'STRICT ORTHOGRAPHIC TOP-DOWN, camera perpendicular to the ground at 90 degrees. Flat overhead projection everywhere. Only roof tops, upper bridge decking, crown tops and ground surfaces are visible: no walls seen from the side, no vertical supports, trunks, undersides, horizon, sky, perspective or isometric angle. Show obstacle outlines, clear playable ground, floor textures, readable pathways and entrances. Use even, readable illumination and modest shadows, not dramatic cinematic shadows. No grid, UI, letters, labels, compass or frame.',
    sketch: 'The attached image is a rough schematic layout, not line art to trace. Treat marks as intended geography, paths, outlines, connections or zones. Preserve the topological relationships, passages, important openings and distinct crossings that can be inferred from the request and sketch. Do not turn every small symbol into a literal object. Preserve connectivity, but freely refine widths, curves, textures and details to make natural playable terrain. Remove all sketch marks in the final image.'
  },
  location: {
    role: 'Design an atmospheric fantasy RPG location illustration.',
    viewpoint: 'Eye-level or establishing-shot perspective, natural composition, depth and scale. Focus on materials, background details, mood and the environment. No UI, grid, labels or literal composition guides.',
    sketch: 'The attached image is a rough composition guide, indicating the horizon, major structures and foreground elements. Preserve the layout and important relationships while freely refining the outlines and textures. Remove all sketch marks.'
  },
  character: {
    role: 'Create an RPG character illustration with clear anatomy and design.',
    viewpoint: 'Character portrait or full body according to the description; expressive anatomy, clothing and equipment, distinct silhouette, natural proportions. Focus on the character rather than architecture or a map. No text, UI or decorative frame.',
    sketch: 'The attached image is a rough pose or silhouette reference. Preserve the important posture, silhouette and placement, not every line or brushstroke. Remove visible construction marks in the final image.'
  }
};

export function compileImagePrompt(input: ImagePromptInput): string {
  const config = modeInstructions[input.mode];
  const style = imageStyles[input.style];
  return [
    config.role,
    'USER DESCRIPTION:\n' + input.description.trim(),
    'VISUAL STYLE: ' + style.text,
    'VIEWPOINT AND NON-NEGOTIABLE CONSTRAINTS: ' + config.viewpoint,
    input.hasSketch ? 'REFERENCE INTERPRETATION: ' + config.sketch : 'Build the composition from the description alone.',
    'If the style or reference suggests a conflicting camera angle or lighting, prioritize these viewpoint and readability constraints.'
  ].join('\n\n');
}
