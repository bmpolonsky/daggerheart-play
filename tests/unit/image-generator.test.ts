import { describe, expect, it, vi } from 'vitest';
import { changeView, fitView, maxZoom, shapeEnds } from '../../src/tools/image-generator/sketchGeometry';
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

import { checkServerImageAccess, createServerImageGateway } from '../../src/tools/image-generator/serverGateway';
describe('server image gateway contract', () => {
  const config = {endpoint:'https://test.example/functions/v1/rpg-image', getAccessToken:async()=> 'app-session-token', applicationHeaders:{apikey:'public-key'} };
  it('requires an app credential before any network request, rejects insecure endpoints',async()=>{
    const request=vi.fn();
    const gate=createServerImageGateway({...config,getAccessToken:async()=>null,request:request as any});
    await expect(gate({model:base.model,size:base.size,prompt:'Map',quality:'medium'},new AbortController().signal)).rejects.toThrow('Войдите');
    expect(request).not.toHaveBeenCalled();
    expect(()=>createServerImageGateway({...config,endpoint:'http://test.example'})).toThrow('Небезопасный');
  });
  it('checks access without a paid POST and filters malformed entitlement data',async()=>{
    const request=vi.fn().mockResolvedValue(new Response(JSON.stringify({allowed:true,remaining:5}),{headers:{'Content-Type':'application/json'}}));
    expect(await checkServerImageAccess({...config,request:request as any})).toEqual({allowed:true,remaining:5});
    expect(request).toHaveBeenCalledWith(config.endpoint,expect.objectContaining({method:'GET',cache:'no-store',redirect:'error'}));
    request.mockResolvedValueOnce(new Response('',{status:403}));
    expect(await checkServerImageAccess({...config,request:request as any})).toEqual({allowed:false});
  });
  it('sends only the app token and generation parameters, accepts binary image response',async()=>{
    const request=vi.fn().mockResolvedValue(new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/webp'}}));
    const input = {model:base.model,size:base.size,prompt:'Map',quality:'medium' as const};
    const image=await createServerImageGateway({...config,request:request as any})(input,new AbortController().signal);
    expect(image.type).toBe('image/webp');
    const [endpoint, options]=request.mock.calls[0];
    expect(endpoint).toBe(config.endpoint);
    expect(options.headers.get('Authorization')).toBe('Bearer app-session-token');
    expect(options.headers.get('apikey')).toBe('public-key');
    expect(JSON.parse(options.body)).toEqual(input);
    expect(options.redirect).toBe('error');
    expect(options.credentials).toBe('omit');
  });
  it('does not disclose a raw upstream error or follow a URL returned in JSON',async()=>{
    const request=vi.fn().mockResolvedValue(new Response('private diagnostic material',{status:429}));
    const input={model:base.model,size:base.size,prompt:'Map',quality:'medium' as const};
    const gate=createServerImageGateway({...config,request:request as any});
    await expect(gate(input,new AbortController().signal)).rejects.toThrow('баланс');
    request.mockResolvedValueOnce(new Response(JSON.stringify({url:'https://outside.example/image'}),{headers:{'Content-Type':'application/json'}}));
    await expect(gate(input,new AbortController().signal)).rejects.toThrow('не вернул');
    expect(request).toHaveBeenCalledTimes(2);
  });
});

import { compileManualPrompt, pngSketchBlob, pastedImageFiles, validateImportedImage } from '../../src/tools/image-generator/manualHandoff';
import { readImageGeneratorFlag, IMAGE_GENERATOR_FLAG_KEY } from '../../src/tools/image-generator/experimentalFlag';
describe('manual image handoff', () => {
  it('uses one plain text prompt with sketch instructions and chosen orientation',()=>{
    const prompt=compileManualPrompt({...base,hasSketch:true},'1024x1536');
    expect(prompt).toContain('REFERENCE INTERPRETATION');
    expect(prompt).toContain('portrait (2:3)');
    expect(prompt).toContain(base.description);
  });
  it('converts only a PNG data URL to an image blob, with no mixed text format',async()=>{
    const blob=pngSketchBlob('data:image/png;base64,AAEC');
    expect(blob.type).toBe('image/png'); expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0,1,2]));
    expect(()=>pngSketchBlob('data:text/plain;base64,AAEC')).toThrow('PNG');
  });
  it('filters text paste and accepts images without taking the text',()=>{
    const image=new File(['mock'],'result.png',{type:'image/png'});
    const item={kind:'file',type:'image/png',getAsFile:()=>image};
    expect(pastedImageFiles({items:[{kind:'string',type:'text/plain'}],files:[]} as any)).toEqual([]);
    expect(pastedImageFiles({items:[item],files:[image]} as any)).toEqual([image]);
    expect(validateImportedImage(image)).toBe(image);
    expect(()=>validateImportedImage(new File(['x'],'bad.svg',{type:'image/svg+xml'}))).toThrow('PNG');
  });
  it('defaults the experimental preference to off and never trusts malformed values',()=>{
    expect(readImageGeneratorFlag({getItem:()=>null})).toBe(false);
    expect(readImageGeneratorFlag({getItem:key=>key===IMAGE_GENERATOR_FLAG_KEY?'true':null})).toBe(true);
    expect(readImageGeneratorFlag({getItem:()=> 'yes'})).toBe(false);
    expect(readImageGeneratorFlag({getItem:()=>{throw Error('blocked')}} as any)).toBe(false);
  });
});

describe('sketch geometry', () => {
  it('constructs centered and constrained shapes across quadrants', () => {
    const origin = { x: 200, y: 120 };
    expect(shapeEnds('rect', origin, { x: 120, y: 160 }, true, true)).toEqual({
      a: { x: 280, y: 40 }, b: { x: 120, y: 200 }
    });
    expect(shapeEnds('ellipse', origin, { x: 120, y: 160 }, false, true)).toEqual({
      a: { x: 280, y: 80 }, b: { x: 120, y: 160 }
    });
    expect(shapeEnds('line', origin, { x: 120, y: 115 }, true, false).b).toEqual({ x: 120, y: 120 });
    expect(shapeEnds('line', origin, { x: 211, y: 190 }, true, false).b).toEqual({ x: 200, y: 190 });
    expect(shapeEnds('line', origin, { x: 251, y: 50 }, true, false).b).toEqual({ x: 270, y: 50 });
  });

  it('keeps the zoom anchor fixed and clamps panning to the paper', () => {
    const anchor = { x: .25, y: .75 };
    const view = changeView(fitView, anchor, anchor, 2);
    expect(view).toEqual({ x: -.25, y: -.75, zoom: 2 });
    expect(changeView(view, anchor, { x: 1, y: 0 }, 1)).toEqual({ x: 0, y: -1, zoom: 2 });
    expect(changeView(view, anchor, anchor, 100).zoom).toBe(maxZoom);
    expect(changeView(view, anchor, anchor, .1)).toEqual(fitView);
  });
});
