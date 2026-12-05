import { DBSchema, IDBPDatabase, openDB } from 'idb';
import {
  GeminiContent,
  GeminiPart,
  SerializedMedia,
  SessionRecord,
  TurnRecord
} from '../types/protocol';

interface VaultSchema extends DBSchema {
  sessions: {
    key: string;
    value: SessionRecord;
    indexes: { 'by-updated': number };
  };
  turns: {
    key: string;
    value: TurnRecord;
    indexes: { 'by-session': string };
  };
}

const DB_NAME = 'aegis_mk85_vault';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<VaultSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<VaultSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<VaultSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sessions')) {
          const sStore = db.createObjectStore('sessions', { keyPath: 'id' });
          sStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('turns')) {
          const tStore = db.createObjectStore('turns', { keyPath: 'id' });
          tStore.createIndex('by-session', 'sessionId');
        }
      }
    });
  }
  return dbPromise;
}

export async function listSessions(): Promise<SessionRecord[]> {
  const db = await getDb();
  const all = await db.getAll('sessions');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createSession(title?: string, personaId = 'architect'): Promise<SessionRecord> {
  const db = await getDb();
  const now = Date.now();
  const session: SessionRecord = {
    id: `ses_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: title?.trim() || `SESSION // ${new Date(now).toLocaleTimeString()}`,
    personaId,
    createdAt: now,
    updatedAt: now,
    turnCount: 0,
    totalTokens: 0
  };
  await db.put('sessions', session);
  return session;
}

export async function getSessionTurns(sessionId: string): Promise<TurnRecord[]> {
  const db = await getDb();
  const turns = await db.getAllFromIndex('turns', 'by-session', sessionId);
  return turns.sort((a, b) => a.seq - b.seq);
}

/**
 * Transactional History Commit:
 * Never stores empty model turns so multi-turn context can never fail with 400 empty parts.
 */
export async function saveTurn(turn: TurnRecord): Promise<void> {
  if (!turn.modelText.trim()) return;
  const db = await getDb();
  const tx = db.transaction(['turns', 'sessions'], 'readwrite');
  await tx.objectStore('turns').put(turn);

  const session = await tx.objectStore('sessions').get(turn.sessionId);
  if (session) {
    session.updatedAt = Date.now();
    session.turnCount += 1;
    session.totalTokens += turn.metrics.totalTokens || 0;
    if (session.turnCount === 1 && turn.userText.trim()) {
      session.title = turn.userText.trim().slice(0, 32);
    }
    await tx.objectStore('sessions').put(session);
  }
  await tx.done;
}

export async function deleteTurn(turnId: string): Promise<void> {
  const db = await getDb();
  const turn = await db.get('turns', turnId);
  if (!turn) return;

  const tx = db.transaction(['turns', 'sessions'], 'readwrite');
  await tx.objectStore('turns').delete(turnId);

  const session = await tx.objectStore('sessions').get(turn.sessionId);
  if (session) {
    session.turnCount = Math.max(0, session.turnCount - 1);
    session.totalTokens = Math.max(0, session.totalTokens - (turn.metrics.totalTokens || 0));
    session.updatedAt = Date.now();
    await tx.objectStore('sessions').put(session);
  }
  await tx.done;
}

export async function clearSessionTurns(sessionId: string): Promise<void> {
  const db = await getDb();
  const turns = await db.getAllFromIndex('turns', 'by-session', sessionId);
  const tx = db.transaction(['turns', 'sessions'], 'readwrite');
  for (const t of turns) {
    await tx.objectStore('turns').delete(t.id);
  }
  const session = await tx.objectStore('sessions').get(sessionId);
  if (session) {
    session.turnCount = 0;
    session.totalTokens = 0;
    session.updatedAt = Date.now();
    await tx.objectStore('sessions').put(session);
  }
  await tx.done;
}

export function blobToBase64Data(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Reconstructs clean Gemini API `contents[]` strictly excluding `thoughtText`
 * while preserving `thoughtSignature` and replaying stored multimodal blobs.
 */
export async function buildGeminiContents(
  historyTurns: TurnRecord[],
  newUserText: string,
  newMedia: SerializedMedia[]
): Promise<GeminiContent[]> {
  const contents: GeminiContent[] = [];

  for (const turn of historyTurns) {
    if (!turn.modelText.trim()) continue;

    const userParts: GeminiPart[] = [];
    for (const media of turn.mediaBlobs) {
      const base64 = await blobToBase64Data(media.blob);
      userParts.push({
        inlineData: {
          mimeType: media.mimeType,
          data: base64
        }
      });
    }
    if (turn.userText.trim()) {
      userParts.push({ text: turn.userText });
    }
    if (userParts.length === 0) continue;

    const modelPart: GeminiPart = { text: turn.modelText };
    if (turn.thoughtSignature) {
      modelPart.thoughtSignature = turn.thoughtSignature;
    }

    contents.push({ role: 'user', parts: userParts });
    contents.push({ role: 'model', parts: [modelPart] });
  }

  const currentParts: GeminiPart[] = [];
  for (const media of newMedia) {
    currentParts.push({
      inlineData: {
        mimeType: media.mimeType,
        data: media.data
      }
    });
  }
  if (newUserText.trim()) {
    currentParts.push({ text: newUserText });
  }
  contents.push({ role: 'user', parts: currentParts });

  return contents;
}

export interface VaultSearchMatch {
  sessionId: string;
  sessionTitle: string;
  seq: number;
  createdAt: number;
  userText: string;
  modelExcerpt: string;
  score: number;
}

export interface VaultSearchResult {
  totalSessions: number;
  totalTurns: number;
  matches: VaultSearchMatch[];
}

export async function searchVaultMemory(query: string, limit = 5): Promise<VaultSearchResult> {
  const db = await getDb();
  const [sessions, turns] = await Promise.all([db.getAll('sessions'), db.getAll('turns')]);
  const maxMatches = Math.max(1, Math.min(12, Math.floor(limit || 5)));

  const sessionMap = new Map<string, SessionRecord>();
  for (const s of sessions) {
    sessionMap.set(s.id, s);
  }

  const normalizedQuery = query.trim().toLowerCase();
  const tokens = normalizedQuery
    .split(/[^a-z0-9_]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const genericQuery =
    tokens.length === 0 ||
    /^(all|latest|recent|history|last|semua|terakhir|riwayat|tadi)$/.test(normalizedQuery);

  const scored: VaultSearchMatch[] = [];
  for (const t of turns) {
    if (!t.modelText.trim() && !t.userText.trim()) continue;
    const ses = sessionMap.get(t.sessionId);
    const title = ses?.title || 'SESSION';
    const haystackUser = (t.userText || '').toLowerCase();
    const haystackModel = (t.modelText || '').toLowerCase();
    const haystackTitle = title.toLowerCase();

    let score = 0;
    if (!genericQuery) {
      if (haystackUser.includes(normalizedQuery)) score += 6;
      if (haystackModel.includes(normalizedQuery)) score += 5;
      if (haystackTitle.includes(normalizedQuery)) score += 3;
      for (const tok of tokens) {
        if (haystackUser.includes(tok)) score += 3;
        if (haystackModel.includes(tok)) score += 2;
        if (haystackTitle.includes(tok)) score += 1.5;
      }
      if (score === 0) continue;
    }

    const excerpt = t.modelText.replace(/\s+/g, ' ').trim();
    scored.push({
      sessionId: t.sessionId,
      sessionTitle: title,
      seq: t.seq,
      createdAt: t.createdAt,
      userText: (t.userText || '[OPTICAL DIRECTIVE]').slice(0, 180),
      modelExcerpt: excerpt.length > 260 ? `${excerpt.slice(0, 260)}...` : excerpt,
      score
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.createdAt - a.createdAt;
  });

  return {
    totalSessions: sessions.length,
    totalTurns: turns.length,
    matches: scored.slice(0, maxMatches)
  };
}
