export const COLORS = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'green',
  'gray',
  'white',
] as const;

export type Color = (typeof COLORS)[number];
export type NoteType = 'text' | 'checklist';

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /** 1 for a sub-item of the item above it. Left out for top-level items. */
  indent?: 1;
}

export interface Attachment {
  name: string;
  type: string;
  data: string;
}

export interface Details {
  folder: string;
  tags: string[];
  files: Attachment[];
  tint: string;
}

export interface Note {
  details?: Details;
  id: string;
  type: NoteType;
  title: string;
  content: string;
  items: ChecklistItem[];
  color: Color;
  pinned: boolean;
  archived: boolean;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
  /** When to send a notification for this note, if ever. */
  reminder_at?: number | null;
}

export class ValidationError extends Error {}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TEXT = 200_000;
const MAX_ITEMS = 2_000;

function str(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`);
  if (value.length > max) throw new ValidationError(`${field} is too long`);
  return value;
}

function time(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(`${field} must be a timestamp`);
  }
  return Math.floor(value);
}

export function validateId(id: unknown): string {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new ValidationError('invalid id');
  return id;
}

const fileTypes = new Set('image/png image/jpeg image/webp image/gif application/pdf text/plain text/csv application/vnd.openxmlformats-officedocument.wordprocessingml.document application/vnd.openxmlformats-officedocument.spreadsheetml.sheet application/vnd.openxmlformats-officedocument.presentationml.presentation application/vnd.oasis.opendocument.text application/vnd.oasis.opendocument.spreadsheet'.split(' '));

function validateDetails(value: unknown): Details {
  if (!value || typeof value !== 'object') throw new ValidationError('invalid details');
  const { folder, tags, files, tint } = value as Record<string, unknown>;
  if (!Array.isArray(tags) || tags.length > 20 || !Array.isArray(files) || files.length > 10)
    throw new ValidationError('invalid tags or files');
  const color = str(tint, 'tint', 7);
  if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new ValidationError('invalid tint');
  let remaining = 4 * 1024 * 1024;
  return {
    folder: str(folder, 'folder', 80).trim(),
    tags: [...new Set(tags.map((tag) => str(tag, 'tag', 40).trim()).filter(Boolean))],
    tint: color,
    files: files.map((file) => {
      const name = str(file?.name, 'filename', 180).trim();
      const type = str(file?.type, 'mime', 120);
      const data = str(file?.data, 'data', Math.ceil(remaining / 3) * 4);
      if (!name || /[\\/\x00-\x1f]/.test(name) || !fileTypes.has(type) || !data)
        throw new ValidationError('invalid attachment');
      const bytes = Buffer.from(data, 'base64');
      remaining -= bytes.length;
      if (remaining < 0 || bytes.toString('base64') !== data) throw new ValidationError('invalid attachment data');
      return { name, type, data };
    }),
  };
}

const suffix = ' (conflito)';
export function conflictTitle(title: string) {
  const prefix = (title || 'Nota').slice(0, 1000 - suffix.length);
  return prefix.replace(/[\uD800-\uDBFF]$/, '') + suffix;
}

// 1.6.0 appended a marker to an already full title. Keep all the original text.
export function repairTitle(value: unknown) {
  return typeof value === 'string' && value.length > 1000 && value.endsWith(suffix)
    ? value.slice(0, -suffix.length) : value;
}

export function validateNote(input: unknown): Note {
  if (!input || typeof input !== 'object') throw new ValidationError('note must be an object');
  const n = input as Record<string, unknown>;

  const type = n.type === 'checklist' ? 'checklist' : 'text';
  const color = COLORS.includes(n.color as Color) ? (n.color as Color) : 'yellow';

  const rawItems = n.items ?? [];
  if (!Array.isArray(rawItems)) throw new ValidationError('items must be an array');
  if (rawItems.length > MAX_ITEMS) throw new ValidationError('too many items');
  const items = rawItems.map((raw, i): ChecklistItem => {
    if (!raw || typeof raw !== 'object') throw new ValidationError(`items[${i}] must be an object`);
    const item = raw as Record<string, unknown>;
    return {
      id: validateId(item.id),
      text: str(item.text, `items[${i}].text`, 10_000),
      done: item.done === true,
      ...(item.indent === 1 && { indent: 1 as const }),
    };
  });

  const updated_at = time(n.updated_at, 'updated_at');
  return {
    id: validateId(n.id),
    ...(n.details !== undefined && { details: validateDetails(n.details) }),
    type,
    title: str(repairTitle(n.title), 'title', 1_000),
    content: str(n.content, 'content', MAX_TEXT),
    items,
    color,
    pinned: n.pinned === true,
    archived: n.archived === true,
    deleted_at: n.deleted_at === null || n.deleted_at === undefined ? null : time(n.deleted_at, 'deleted_at'),
    created_at: n.created_at === undefined ? updated_at : time(n.created_at, 'created_at'),
    updated_at,
    reminder_at: n.reminder_at === null || n.reminder_at === undefined ? null : time(n.reminder_at, 'reminder_at'),
  };
}

export interface Template {
  id: string;
  /** Shown in the "new note" menu. */
  name: string;
  type: NoteType;
  title: string;
  content: string;
  /** Item texts; notes made from the template start with them unticked. */
  items: string[];
  color: Color;
}

export interface Settings {
  /** A name for each colour, e.g. green = "Compras". Unnamed colours are left out. */
  color_names: Partial<Record<Color, string>>;
  templates: Template[];
  /** Note ids in the order chosen by hand (sort "Manual"). Notes not listed come first. */
  order: string[];
}

export const DEFAULT_SETTINGS: Settings = { color_names: {}, templates: [], order: [] };
const MAX_ORDER = 20_000;
const MAX_TEMPLATES = 30;

function validateTemplate(input: unknown, i: number): Template {
  if (!input || typeof input !== 'object') throw new ValidationError(`templates[${i}] must be an object`);
  const t = input as Record<string, unknown>;
  const items = t.items ?? [];
  if (!Array.isArray(items) || items.length > MAX_ITEMS) throw new ValidationError(`templates[${i}].items must be a list`);
  const type = t.type === 'checklist' ? 'checklist' : 'text';
  const name = str(t.name, `templates[${i}].name`, 60).trim();
  if (!name) throw new ValidationError(`templates[${i}].name must not be empty`);
  return {
    id: validateId(t.id),
    name,
    type,
    title: str(t.title, `templates[${i}].title`, 1_000),
    content: type === 'text' ? str(t.content, `templates[${i}].content`, MAX_TEXT) : '',
    items: type === 'checklist' ? items.map((text, j) => str(text, `templates[${i}].items[${j}]`, 10_000)) : [],
    color: COLORS.includes(t.color as Color) ? (t.color as Color) : 'yellow',
  };
}

export function validateSettings(input: unknown): Settings {
  if (!input || typeof input !== 'object') throw new ValidationError('settings must be an object');
  const raw = (input as Record<string, unknown>).color_names ?? {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('color_names must be an object');
  const color_names: Settings['color_names'] = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!COLORS.includes(key as Color)) throw new ValidationError(`unknown colour: ${key}`);
    const name = str(value, `color_names.${key}`, 40).trim();
    if (name) color_names[key as Color] = name;
  }
  const templates = (input as Record<string, unknown>).templates ?? [];
  if (!Array.isArray(templates)) throw new ValidationError('templates must be a list');
  if (templates.length > MAX_TEMPLATES) throw new ValidationError(`at most ${MAX_TEMPLATES} templates`);
  const order = (input as Record<string, unknown>).order ?? [];
  if (!Array.isArray(order) || order.length > MAX_ORDER) throw new ValidationError('order must be a list of note ids');
  return { color_names, templates: templates.map(validateTemplate), order: [...new Set(order.map(validateId))] };
}

/** Compare each edit with the last common base. A missing key represents deletion. */
export function mergeSettings(base: Settings, local: Settings, remote: Settings): Settings | null {
  let conflict = false;
  function choose<T>(before: T, mine: T, theirs: T): T {
    const equal = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
    if (equal(mine, before)) return theirs;
    if (!equal(theirs, before) && !equal(theirs, mine)) conflict = true;
    return mine;
  }
  const color_names: Settings['color_names'] = {};
  for (const key of COLORS) {
    const name = choose(base.color_names[key], local.color_names[key], remote.color_names[key]);
    if (name) color_names[key] = name;
  }
  const templates: Template[] = [];
  const ids = new Set([...remote.templates, ...local.templates].map(t => t.id));
  for (const id of ids) {
    const find = (s: Settings) => s.templates.find(t => t.id === id);
    const template = choose(find(base), find(local), find(remote));
    if (template) templates.push(template);
  }
  const order = choose(base.order, local.order, remote.order);
  return conflict ? null : validateSettings({ color_names, templates, order });
}
