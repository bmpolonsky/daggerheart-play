import { type Model, type Entry, isObject, key, token } from '@bmpolonsky/roomstep';
import { strToU8, strFromU8, zlibSync, unzlibSync } from 'fflate';
import type { PersistedState } from '../rules/types';
import { isPersistedStateContract } from '../migrations/persistedState';

export const GAME = 'daggerheart.play.v1';
const MAX_PACKED = 235_000;
export class BoardSizeError extends Error {
  readonly code = 'board_too_large';
  constructor(readonly byteSize: number, readonly limitBytes: number) {
    super(limitBytes === MAX_PACKED ? 'Слишком большая сцена. Вынесите изображения в файлы.' : 'Слишком много данных в открытой сцене.');
    this.name = 'BoardSizeError';
  }
}
type Fields = Record<string, string>;
type Chunk = { type: 'table'; id: string; base: string; index: number; last: boolean; data: string };
export type Command = Chunk | { type: 'packet'; id: string };
type Stream = { id: string; next: number; data: string };
export interface Board {
  revision: string;
  fields: Fields;
  stream: Stream | null;
}

export function emptyBoard(): Board {
  return { revision: 'empty', fields: {}, stream: null };
}

function pack(value: unknown) {
  const raw = strToU8(JSON.stringify(value));
  if (raw.byteLength > 4_000_000) throw new BoardSizeError(raw.byteLength, 4_000_000);
  const data = btoa(strFromU8(zlibSync(raw, { level: 3 }), true));
  if (data.length > MAX_PACKED) throw new BoardSizeError(data.length, MAX_PACKED);
  return data;
}

function unpack(value: string) {
  if (typeof value !== 'string' || value.length > MAX_PACKED) throw Error('Invalid table frame');
  return JSON.parse(strFromU8(unzlibSync(strToU8(atob(value), true), { out: new Uint8Array(4_000_001) })));
}

// Each actor is independent of the scene. A token drag never resends the character sheets or chat.
export function fields(view: PersistedState): Fields {
  const { characters: { entities, ...characters }, sceneTable: { scenes, ...table }, ...rest } = view;
  const parts: Record<string, unknown> = { ...rest, characters, table, scenes };
  for (const [id, actor] of Object.entries(entities)) parts['actor.' + id] = actor;
  return Object.fromEntries(Object.entries(parts).map(([k, value]) => [k, JSON.stringify(value)]));
}

export function materialize(parts: Fields): PersistedState {
  const { characters, table, scenes, ...rest } = Object.fromEntries(
    Object.entries(parts).filter(([k]) => !k.startsWith('actor.')).map(([k, v]) => [k, JSON.parse(v)])
  );
  const entities = Object.fromEntries(Object.entries(parts)
    .filter(([k]) => k.startsWith('actor.')).map(([k, v]) => [k.slice(6), JSON.parse(v)]));
  const view = { ...rest, characters: { ...characters, entities }, sceneTable: { ...table, scenes } };
  if (!isPersistedStateContract(view)) throw Error('Invalid public table');
  return view;
}

export function changes(board: Board, next: Fields, force = false): Chunk[] {
  const keys = new Set([...Object.keys(board.fields), ...Object.keys(next)]);
  const changes = [...keys].filter(k => board.fields[k] !== next[k]).map(k => [k, next[k] ?? null]);
  if (!changes.length && !force) return [];
  pack(next); // verify the next checkpoint fits BEFORE publishing its first fragment
  const data = pack(changes);
  const id = token();
  const chunks = data.match(/.{1,3500}/g)!;
  return chunks.map((data, index) => ({
    type: 'table', base: board.revision, id, index, data, last: index === chunks.length - 1
  }));
}

export const boardModel: Model<Board, Command> = {
  game: GAME,
  encode: state => ({ revision: state.revision, view: pack(state.fields), stream: state.stream }),
  decode(raw) {
    if (isObject(raw) && raw.revision === 'empty' && raw.view === null) return emptyBoard();
    if (!isObject(raw) || !key(raw.revision) || typeof raw.view !== 'string') throw Error('Invalid frame');
    const fields = unpack(raw.view);
    if (raw.revision !== 'empty') materialize(fields);
    return { revision: raw.revision, fields, stream: raw.stream as Stream | null };
  },
  parse(raw) {
    if (!isObject(raw) || !key(raw.id)) return null;
    if (raw.type === 'packet') return { type: raw.type, id: raw.id };
    if (raw.type !== 'table' || !key(raw.base) || !Number.isSafeInteger(raw.index) ||
        typeof raw.data !== 'string' || raw.data.length > 3500 || typeof raw.last !== 'boolean') return null;
    return raw as Chunk;
  },
  apply(board, command, entry: Entry, owner) {
    if (entry.seat !== owner || command.type !== 'table' || command.base !== board.revision) return;
    if (command.index === 0) board.stream = { id: command.id, next: 0, data: '' };
    const stream = board.stream;
    if (!stream || stream.id !== command.id || stream.next !== command.index) return;
    stream.next++;
    stream.data += command.data;
    if (stream.data.length > MAX_PACKED) { board.stream = null; return; }
    if (!command.last) return;
    board.stream = null;
    const next = new Map(Object.entries(board.fields));
    for (const [name, value] of unpack(stream.data)) {
      if (value === null) next.delete(name);
      else next.set(name, value);
    }
    board.fields = Object.fromEntries(next);
    board.revision = command.id;
  }
};
