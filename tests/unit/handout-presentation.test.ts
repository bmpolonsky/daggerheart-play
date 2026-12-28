import { describe, expect, it } from 'vitest';
import { handoutDeletionNotice, handoutPresentation } from '../../src/ui/vtt/playerView/handoutPresentation';

describe('handout access and table presentation', () => {
  it('describes publication before displaying a draft', () => {
    const draft = handoutPresentation(false, false);
    expect(draft.action).toContain('Открыть');
    expect(draft.hint).toContain('доступ сохранится');
  });
  it('distinguishes closing the overlay from revoking access', () => {
    expect(handoutPresentation(true, true).action).toBe('Убрать со стола');
    expect(handoutPresentation(true, false).status).toBe('В раздатке игроков');
    expect(handoutDeletionNotice).toContain('останутся в чате');
  });
});
