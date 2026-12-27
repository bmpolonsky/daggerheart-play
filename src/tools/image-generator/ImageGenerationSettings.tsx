/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { useStream } from '../../core/hooks/useStream';
import { Badge, Button, Checkbox, Notice, SectionHeader, Surface } from '../../ui/components/common';
import { experimentalImageGenerator$, setExperimentalImageGenerator } from './experimentalFlag';
import { configureImageGateway } from './imageGateway';
import { checkServerImageAccess, createServerImageGateway } from './serverGateway';
import { configuredServerImageGateway } from './supabaseImageGateway';
import styles from './ImageGenerator.module.css';

export function ImageGenerationSettings() {
  const enabled = useStream(experimentalImageGenerator$);
  const [checking, setChecking] = useState(false);
  const [access, setAccess] = useState('');
  const [error, setError] = useState(false);
  const config = enabled && configuredServerImageGateway();
  const checkAccess = async () => {
    if (!config || checking) return;
    setChecking(true); setError(false); setAccess(''); configureImageGateway(null);
    try {
      const response = await checkServerImageAccess(config);
      if (!response.allowed || response.remaining === 0) {
        setAccess(response.remaining === 0 ? 'Лимит генераций исчерпан.' : 'Этому аккаунту пока не доступна генерация.');
        setError(true);
        return;
      }
      configureImageGateway(createServerImageGateway(config));
      setAccess(response.remaining === undefined ? 'Генерация доступна.' : 'Осталось генераций: ' + response.remaining);
    } catch (failure) {
      setAccess(failure instanceof Error ? failure.message : 'Не удалось проверить доступ.');
      setError(true);
    } finally { setChecking(false); }
  };
  return (
    <Surface className={styles.connection} tone="subtle" padding="md">
      <SectionHeader title="В этом браузере" subtitle="Эти функции ещё тестируются." actions={<Badge tone={enabled ? 'gold' : 'neutral'}>{enabled ? 'Включено' : 'Выключено'}</Badge>} />
      <Checkbox layout="row" boxPosition="end" wrapLabel label="Генератор изображений" checked={enabled} onChange={e => {
        const value = e.currentTarget.checked;
        setExperimentalImageGenerator(value);
        if (!value) { configureImageGateway(null); setAccess(''); }
      }} />
      <p className={styles.muted}>{enabled ? 'Откройте «Ещё» в чате игры → «Генератор изображений».' : 'Подготовка промпта и эскиза для ChatGPT без API-ключа.'}</p>
      {config && <Button size="sm" variant="secondary" disabled={checking} onClick={() => void checkAccess()}>{checking ? 'Проверяем…' : 'Проверить доступ к серверной генерации'}</Button>}
      {enabled && access && <Notice tone={error ? 'warning' : 'success'}>{access}</Notice>}
    </Surface>
  );
}
