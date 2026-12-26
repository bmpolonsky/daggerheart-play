import { describe, expect, it, vi } from 'vitest';
import { compileImagePrompt, imageStyles } from '../../src/tools/image-generator/prompt';
import { generateRpgImage, generationErrorMessage, type GenerationRequest } from '../../src/tools/image-generator/imageGateway';

const base: GenerationRequest = { mode: 'battlemap', style: 'isometric', description: 'Лесной мост и брод', sketch: 'data:image/png;base64,abcd', model: 'gpt-image-2.5-flare', quality: 'medium', size: '1536x1024' };
describe('direct image generator', () => {
  it('preserves all source styles and eliminates map-perspective conflicts', () => {
    expect(Object.keys(imageStyles)).toHaveLength(17);
    const prompt = compileImagePrompt({...base, hasSketch: true});
    expect(prompt).toContain('Лесной мост и брод');
    expect(prompt).toContain('90 degrees');
    expect(prompt).toContain('no vertical supports');
    expect(prompt).toContain('preserve connectivity'.replace(/^p/, 'P'));
    expect(prompt).not.toContain('Follow the white lines of the sketch exactly');
    expect(prompt).toContain('No grid');
    expect(prompt).toContain('prioritize these viewpoint');
  });
  it('handles the location and character perspectives without map instructions', () => {
    expect(compileImagePrompt({...base, mode:'location', hasSketch:false})).toContain('Eye-level');
    expect(compileImagePrompt({...base, mode:'character', hasSketch:true})).toContain('rough pose or silhouette reference');
  });
  it('sends one image request with the original description and optional reference', async () => {
    const blob = new Blob(['mock'], {type:'image/png'});
    const transport = vi.fn().mockResolvedValue(blob);
    const signal = new AbortController().signal;
    expect(await generateRpgImage(base, signal, transport)).toBe(blob);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({model:base.model,size:base.size,quality:base.quality,image:base.sketch,prompt:expect.stringContaining(base.description)}), signal);
    await generateRpgImage({...base, sketch:null}, signal, transport);
    expect(transport.mock.calls[1][0]).not.toHaveProperty('image');
  });
  it('does not send invalid or unconfigured requests', async () => {
    const transport = vi.fn();
    const signal = new AbortController().signal;
    await expect(generateRpgImage(base, signal, null)).rejects.toThrow('Подключите');
    await expect(generateRpgImage({...base, description:' ', sketch:null}, signal, transport)).rejects.toThrow('Добавьте');
    expect(transport).not.toHaveBeenCalled();
    expect(generationErrorMessage(429)).toContain('баланс');
  });
  it('rejects nonimage responses', async () => {
    await expect(generateRpgImage(base,new AbortController().signal,async()=>new Blob(['error'],{type:'text/html'}))).rejects.toThrow('не вернул');
  });
});
