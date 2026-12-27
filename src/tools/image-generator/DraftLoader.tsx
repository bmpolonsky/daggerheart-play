/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import type { VNode } from 'preact';
import { useStream } from '../../core/hooks/useStream';
import { readSupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import { persistenceService } from '../../services/serviceRegistry';
import { initializeSupabaseMasterAuth, supabaseMasterAuth$ } from '../../services/supabaseClient';
import { Button, ConfirmDialog, Dialog, Notice, Toolbar } from '../../ui/components/common';
import { draftKey, localDraft, type DraftSession } from './imageDraft';

type Loaded = Awaited<ReturnType<DraftSession['load']>> & { session: DraftSession };
type Props = { standalone?: boolean; onClose: () => void; render: (data: Loaded) => VNode };

const config = readSupabaseSessionConfig();

export function DraftLoader({ standalone, onClose, render }: Props) {
  const auth = useStream(supabaseMasterAuth$);
  const worlds = useStream(persistenceService.storedWorlds$);
  const worldId = standalone ? null : worlds.find(world => world.active)?.id;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const profile = !config || auth.status === 'signedOut' || (standalone && auth.status === 'error') ? null :
    auth.status === 'signedIn' && auth.userId ? auth.userId : undefined;
  const key = ready && worldId !== undefined && profile !== undefined ? draftKey(worldId, profile) : '';

  useEffect(() => {
    let live = true;
    setFailed(false);
    void Promise.all([
      !standalone && persistenceService.ensureActiveWorldId(),
      config && initializeSupabaseMasterAuth(config)
    ]).then(() => { if (live) setReady(true); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt, standalone]);

  useEffect(() => {
    let live = true;
    setLoaded(undefined);
    setConfirmReset(false);
    if (key) {
      setFailed(false);
      void (async () => {
        const session = localDraft(key);
        const data = await session.load();
        if (live) setLoaded({ ...data, session });
      })().catch(() => { if (live) setFailed(true); });
    }
    return () => { live = false; };
  }, [key]);

  const retry = () => { setReady(false); setFailed(false); setAttempt(v => v + 1); };
  const reset = async () => {
    setConfirmReset(false);
    setResetting(true);
    try { await localDraft(key).clear(); retry(); }
    catch { setFailed(true); }
    finally { setResetting(false); }
  };

  if (loaded && key && loaded.session.key === key) return render(loaded);
  const problem = failed || (ready && !key && auth.status !== 'loading');
  return (
    <Dialog aria-label="Черновик генератора" onClose={onClose}>
      {problem ? <>
        <Notice role="alert" tone="error">Не удалось открыть черновик. Проверьте доступ к локальному хранилищу и повторите попытку.</Notice>
        <Toolbar>
          {key && <Button disabled={resetting} variant="ghost" onClick={() => setConfirmReset(true)}>Сбросить черновик</Button>}
          <Button variant="secondary" onClick={onClose}>Закрыть</Button>
          <Button disabled={resetting} variant="primary" onClick={retry}>Повторить</Button>
        </Toolbar>
      </> : <span role="status">Открываем черновик…</span>}
      {confirmReset && <ConfirmDialog title="Сбросить черновик?" body={standalone ? "Удалится черновик на этом устройстве." : "Удалится только черновик этого мира на устройстве. Файлы мира останутся."}
        confirmLabel="Сбросить" onConfirm={() => void reset()} onCancel={() => setConfirmReset(false)} />}
    </Dialog>
  );
}
