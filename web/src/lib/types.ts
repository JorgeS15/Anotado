import { t } from './i18n';
export const COLORS = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'green', 'gray', 'white'] as const;
export type Color = (typeof COLORS)[number];

export const COLOR_LABELS: Record<Color, string> = {
  yellow: t('Amarelo'),
  orange: t('Laranja'),
  red: t('Vermelho'),
  pink: t('Rosa'),
  purple: t('Roxo'),
  blue: t('Azul'),
  green: t('Verde'),
  gray: t('Cinzento'),
  white: t('Branco'),
};

export type NoteType = 'text' | 'checklist';

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /** 1 for a sub-item of the item above it. */
  indent?: 1;
}

export interface Attachment {
  name: string;
  type: string;
  data: string;
  blob?: string;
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
  /** When to notify about this note. */
  reminder_at?: number | null;
  /** Local only: the server `updated_at` this device last saw for the note. */
  synced?: number;
}

export interface NoteVersion {
  note_id: string;
  id: number;
  saved_at: number;
  note: Note;
}

export interface ColorNoteRecord {
  source_id: string;
  title: string;
  type: NoteType;
  content: string;
  items: ChecklistItem[];
  color_index: number;
  archived: boolean;
  created_at: number;
  updated_at: number;
}

export interface ColorNotePreview {
  records: ColorNoteRecord[];
  colors: { index: number; count: number; samples: string[]; suggested: Color }[];
}

export type View = 'notes' | 'reminders' | 'archive' | 'trash';
export type SortMode = 'updated' | 'created' | 'color' | 'title' | 'manual';
export type Layout = 'grid' | 'list' | 'dense';
export type Theme = 'auto' | 'light' | 'dark';

export interface Template {
  id: string;
  name: string;
  type: NoteType;
  title: string;
  content: string;
  items: string[];
  color: Color;
}

export interface Settings {
  /** A name for each colour, e.g. green = "Compras". */
  color_names: Partial<Record<Color, string>>;
  templates: Template[];
  /** Note ids in the order chosen by hand. */
  order: string[];
}

export interface BackupInfo {
  name: string;
  size: number;
  created_at: number;
}

export interface UpdateInfo {
  version: string;
  url: string;
}

export interface ServerStatus {
  version: string;
  update: UpdateInfo | null;
  notes: number;
  archived: number;
  trashed: number;
  db_size: number;
  trash_days: number;
  api_token: boolean;
  /** Copy of the backups to WebDAV, if configured. */
  remote: {
    target: string;
    encrypted?: boolean;
    last_ok?: { name: string; at: number };
    last_error?: { message: string; at: number };
  } | null;
  backups: BackupInfo[];
}

export type FontSize = 'small' | 'normal' | 'large';

export interface SessionInfo {
  id: string;
  created_at: number;
  last_seen: number;
  user_agent: string;
  /** The session of this device. */
  current: boolean;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  alg: number;
  sign_count: number;
  created_at: number;
  last_used: number | null;
}
