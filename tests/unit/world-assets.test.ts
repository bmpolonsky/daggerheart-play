import assert from 'node:assert/strict';
import { test } from 'vitest';
import { acceptsWorldAsset, assetKind, assetMetadata, assetUsage, filterWorldAssets, formatAssetSize } from '../../src/domain/tabletop/worldAssets';
import { builtinAssets, catalogGroups, catalogTracks } from '../../src/domain/tabletop/builtinAssets';
import { worldAssetImageSource } from '../../src/domain/game/assetReferences';
import type { MapAsset } from '../../src/domain/tabletop/types';

const asset = (id: string, name: string, mimeType: string, day: string): MapAsset => ({
  id, name, mimeType, storage: 'indexeddb', createdAt: `2026-12-${day}T00:00:00Z`, byteSize: 1024
});
const records = {
  a: asset('a', 'ЛЕС.webp', 'image/webp', '01'),
  b: asset('b', 'ветер.wav', 'audio/wav', '02'),
  c: asset('c', 'Лес.txt', 'text/plain', '03')
};

test('world files filter by kind, match names case-insensitively, and sort newest first', () => {
  assert.deepEqual(filterWorldAssets(records, 'all', ' лес ').map(x => x.id), ['c', 'a']);
  assert.deepEqual(filterWorldAssets(records, 'image', '').map(x => x.id), ['a']);
  assert.deepEqual(filterWorldAssets(records, 'audio', '').map(x => x.id), ['b']);
  assert.deepEqual(filterWorldAssets(records, 'other', '').map(x => x.id), ['c']);
  assert.equal(assetKind({ mimeType: 'IMAGE/PNG' }), 'image');
});

test('scoped uploads reject mismatched and empty files; unrestricted library accepts other files', () => {
  assert.equal(acceptsWorldAsset({ type: 'image/png', size: 1 }, 'image'), true);
  assert.equal(acceptsWorldAsset({ type: 'audio/wav', size: 1 }, 'image'), false);
  assert.equal(acceptsWorldAsset({ type: 'text/plain', size: 1 }, 'all'), true);
  assert.equal(acceptsWorldAsset({ type: 'image/png', size: 0 }, 'all'), false);
  assert.equal(formatAssetSize(0), '0 Б');
  assert.equal(formatAssetSize(1024), '1.0 КБ');
});

test('world image selection keeps existing references and handles legacy linked resources', () => {
  assert.equal(worldAssetImageSource(records.a), 'asset:a');
  assert.equal(worldAssetImageSource({ id: 'r', storage: 'remote', url: 'https://example.test/a.png' }), 'https://example.test/a.png');
});

test('catalog metadata uses the stored format and omits missing dimensions', () => {
  assert.deepEqual(assetMetadata({ ...records.a, width: 640, height: 320 }), {
    type: 'Изображение', format: 'WEBP', dimensions: '640 × 320', size: '1.0 КБ'
  });
  assert.equal(assetMetadata({ ...records.b, mimeType: 'audio/mpeg' }).format, 'MP3');
  assert.equal(assetMetadata({ ...records.b, mimeType: 'audio/webm; codecs=opus' }).format, 'WEBM');
  assert.equal(assetMetadata(records.b).dimensions, '');
  assert.equal(assetMetadata(records.c).format, 'TXT');
});

test('only a completed usage check with zero references allows deletion', () => {
  assert.equal(assetUsage(undefined, false).canDelete, false);
  assert.equal(assetUsage(undefined, true).canDelete, false);
  assert.equal(assetUsage(0, true).canDelete, false);
  assert.equal(assetUsage(1, false).canDelete, false);
  assert.equal(assetUsage(0, false).canDelete, true);
});

test('catalog filters retain the original descriptors and track order within each source', () => {
  const [first, second] = Object.values(builtinAssets).filter(asset => assetKind(asset) === 'audio');
  const tracks = [second, records.b, first];
  const groups = catalogGroups(catalogTracks(tracks, records, 'all'));
  assert.deepEqual(groups, [{ builtin: false, group: [records.b] }, { builtin: true, group: [second, first] }]);
  assert.equal(catalogTracks(tracks, records, 'world')[0], records.b);
  assert.deepEqual(catalogTracks(tracks, records, 'builtin'), [second, first]);
});
