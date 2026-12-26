/** @jsxImportSource preact */
import { Sparkles } from 'lucide-react';
import { useState } from 'preact/hooks';
import { Button, Notice, SectionHeader, Surface } from '../../ui/components/common';
import { ImageGeneratorDialog } from './ImageGeneratorDialog';
import styles from './ImageGenerator.module.css';

export function ImageGenerationSettings() {
  const [open, setOpen] = useState(false);
  return (
    <Surface className={styles.connection} tone="subtle" padding="md">
      <SectionHeader title="Генератор изображений" subtitle="Экспериментальный инструмент мастера" />
      <Notice>Создавайте карты, локации и персонажей из описания и эскиза. Генерация требует собственного ключа OpenAI.</Notice>
      <Button size="sm" iconBefore={<Sparkles size={15} />} onClick={() => setOpen(true)}>Открыть генератор</Button>
      {open && <ImageGeneratorDialog onClose={() => setOpen(false)} />}
    </Surface>
  );
}
