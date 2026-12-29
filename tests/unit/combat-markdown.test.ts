import assert from 'node:assert/strict';
import { test } from 'vitest';
import { RichText } from '../../src/ui/components/common/RichText';

test('the shared combat text renderer treats attempted attribute injection as text', () => {
  const result = RichText({ text: '### Title\n**Strong**\n[Label](https://example.invalid/" data-audit="marker)\n<img src=x>' });
  const elements: Array<{ type: unknown; props: Record<string, unknown> }> = [];
  const visit = (child: unknown): string => {
    if (Array.isArray(child)) return child.map(visit).join('');
    if (child == null || typeof child === 'boolean') return '';
    if (typeof child !== 'object') return String(child);
    const node = child as { type: unknown; props: Record<string, unknown> };
    elements.push(node);
    return visit(node.props?.children);
  };
  const text = visit(result);
  assert.ok(text.includes('Label'));
  assert.ok(elements.some(node => node.type === 'h5'));
  assert.ok(elements.some(node => node.type === 'strong'));
  assert.ok(elements.every(node => !Object.hasOwn(node.props, 'dangerouslySetInnerHTML') && !Object.hasOwn(node.props, 'data-audit')));
  assert.ok(!elements.some(node => node.type === 'img' || node.type === 'a'));
});
