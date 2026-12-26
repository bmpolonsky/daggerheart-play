import assert from 'node:assert/strict';
import { test } from 'vitest';
import { acceptsWorldAsset, assetKind, filterWorldAssets, formatAssetSize } from '../../src/domain/tabletop/worldAssets';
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
