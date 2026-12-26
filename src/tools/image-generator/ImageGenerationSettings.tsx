/** @jsxImportSource preact */
import { Sparkles } from 'lucide-react';
import { useState } from 'preact/hooks';
import { Button, Notice, SectionHeader, Surface } from '../../ui/components/common';
import { ImageGeneratorDialog } from './ImageGeneratorDialog';
import { checkServerImageAccess, createServerImageGateway } from './serverGateway';
import { configuredServerImageGateway } from './supabaseImageGateway';
import type { ImageGateway } from './imageGateway';
import styles from './ImageGenerator.module.css';

export function ImageGenerationSettings() {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [access, setAccess] = useState('');
  const [error, setError] = useState(false);
  const [gateway, setGateway] = useState<ImageGateway | null>(null);
  const config = configuredServerImageGateway();
  const checkAccess = async () => {
    if (!config || checking) return;
    setChecking(true); setError(false); setAccess(''); setGateway(null);
    try {
      const response = await checkServerImageAccess(config);
      if (!response.allowed || response.remaining === 0) {
        setAccess(response.remaining === 0 ? 'Лимит генераций исчерпан.' : 'Этому аккаунту пока не доступна генерация.');
        setError(true);
        return;
      }
      setGateway(() => createServerImageGateway(config));
      setAccess(response.remaining === undefined ? 'Генерация доступна.' : 'Осталось генераций: ' + response.remaining);
    } catch (failure) {
      setAccess(failure instanceof Error ? failure.message : 'Не удалось проверить доступ.');
      setError(true);
    } finally { setChecking(false); }
  };
  return (
    <Surface className={styles.connection} tone="subtle" padding="md">
      <SectionHeader title="Генератор изображений" subtitle="Экспериментальный инструмент мастера" />
      <Notice>Создавайте карты, локации и персонажей из описания и эскиза. Платную генерацию можно подключить только через настроенный сервер.</Notice>
      {config && <Button size="sm" variant="secondary" disabled={checking} onClick={() => void checkAccess()}>{checking ? 'Проверяем…' : 'Проверить доступ к генерации'}</Button>}
      {access && <Notice tone={error ? 'warning' : 'success'}>{access}</Notice>}
      <Button size="sm" iconBefore={<Sparkles size={15} />} onClick={() => setOpen(true)}>Открыть генератор</Button>
      {open && <ImageGeneratorDialog onClose={() => setOpen(false)} gateway={gateway ?? undefined} />}
    </Surface>
  );
}
