/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { persistenceService } from '../../services/serviceRegistry';
import { Button, Notice, Surface, Toolbar } from '../components/common';

export function LibraryRecovery() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = async () => {
    setBusy(true);
    setError('');
    try {
      const json = await persistenceService.rawLibraryRecoveryJson();
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'play-library-recovery-' + new Date().toISOString().slice(0, 10) + '.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось скачать исходную запись.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="app-loading">
    <Surface padding="md" style={{ width: 'min(92vw, 560px)', textAlign: 'left' }}>
      <h1>Не удалось открыть библиотеку миров</h1>
      <Notice tone="error" role="alert">Запись отключена. Исходные данные не перезаписаны.</Notice>
      <p>Причина может быть в повреждении записи или несовместимой версии приложения. Не очищайте данные браузера. Скачайте исходную запись для восстановления и попробуйте актуальную версию приложения.</p>
      <p>Файл JSON содержит данные миров и ссылки на ресурсы, но не сами изображения и музыку. Это аварийная копия записи, а не полноценный архив мира.</p>
      <Toolbar>
        <Button disabled={busy} onClick={() => void download()}>Скачать исходную библиотеку</Button>
        <Button variant="secondary" disabled={busy} onClick={() => location.reload()}>Перезагрузить</Button>
      </Toolbar>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
    </Surface>
  </div>;
}
