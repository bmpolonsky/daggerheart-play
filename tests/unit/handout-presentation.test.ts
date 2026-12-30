import { describe, expect, it } from 'vitest';
import { handoutDeletionNotice, handoutPresentation, handoutRevokeNotice } from '../../src/ui/vtt/playerView/handoutPresentation';

describe('handout sharing', () => {
  it('describes one publication action and persistent access', () => {
    const draft = handoutPresentation(false);
    expect(draft.action).toBe('Поделиться с игроками');
    expect(draft.hint).toContain('в чате');
    expect(draft.hint).toContain('в раздатке');
  });
  it('distinguishes sharing again and limited revocation', () => {
    expect(handoutPresentation(true).action).toBe('Отправить в чат ещё раз');
    expect(handoutPresentation(true).status).toBe('У игроков');
    expect(handoutDeletionNotice).toContain('останутся в чате');
    expect(handoutRevokeNotice).toContain('У мастера сообщения останутся');
  });
});
