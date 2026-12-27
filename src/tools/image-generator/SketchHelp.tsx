/** @jsxImportSource preact */
import { X } from 'lucide-react';
import { Dialog, IconButton } from '../../ui/components/common';
import styles from './ImageGenerator.module.css';

const commands = [
  ['B / E', 'Карандаш / ластик. Удерживайте E для временного стирания'],
  ['[ / ]', 'Тоньше / толще'],
  ['I или Alt + клик', 'Взять цвет с холста'],
  ['F', 'Залить область одним цветом. Для новых фигур включите заливку рядом с ведром'],
  ['R / O / L', 'Прямоугольник / эллипс / отрезок'],
  ['Shift', 'Квадрат, круг или шаг угла 45°'],
  ['Alt / Option', 'Рисовать фигуру из центра'],
  ['Пробел', 'Перенести фигуру, пока рисуете, или сдвинуть холст'],
  ['Esc', 'Отменить текущий штрих'],
  ['G / S', 'Сетка / привязка фигур и отрезков даже при скрытой сетке'],
  ['⌘ / Ctrl + Z', 'Отменить. С Shift — повторить'],
  ['Колесо / щипок', 'Масштаб под курсором или пальцами'],
  ['Два пальца', 'Сдвинуть увеличенный холст'],
  ['0', 'Показать холст целиком']
];

export function SketchHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog className={styles.help} aria-label="Управление эскизом" title={<h2>Управление эскизом</h2>}
      actions={<IconButton aria-label="Закрыть справку" variant="ghost" onClick={onClose}><X size={18} /></IconButton>} onClose={onClose}>
      <dl>{commands.map(([keys, action]) => <div key={keys}><dt>{keys}</dt><dd>{action}</dd></div>)}</dl>
    </Dialog>
  );
}
