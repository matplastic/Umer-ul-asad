// Quality inspection photos.
//
// The photo goes to Firebase Storage; the pool and the activity log only keep its link. Never put
// the picture itself in a record: a phone photo is bigger than Firestore's 1 MiB document limit,
// so the save is refused together with the approval or rejection it belongs to.
//
// Stored under grn/qc_{poolId}/… : the same folder and depth as the Store and Procurement files, so
// the Storage rules those already rely on cover it too (see procurementFiles.ts).
import { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { app } from './googleDrive';
import type { ActivityLog, QcPhoto, StageHistory } from '../types';

const MAX_SIDE = 1600;                       // px, enough to see a pinhole or a crack
const QUALITY = 0.8;
const MAX_INPUT_BYTES = 40 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60_000;
// Firestore refuses documents over 1 MiB; stay clearly below it.
const SAFE_DOC_CHARS = 900_000;

const isEmbedded = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:image/');

export class PhotoConnectionError extends Error {}

async function shrink(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture could not be opened. Please use a JPG or PNG photo.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This picture could not be prepared. Please try again.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', QUALITY));
  if (!blob) throw new Error('This picture could not be prepared. Please try again.');
  return blob;
}

/** Stores one photo and returns its link. Throws an Error whose message can be shown to the user. */
export async function uploadQcPhoto(file: Blob, poolId: string, stageId: string): Promise<string> {
  if (file.size > MAX_INPUT_BYTES) throw new Error('This picture is too large. Please use one under 40 MB.');
  if (!app.options.storageBucket) throw new Error('Photo storage is not set up yet. Please tell the ERP administrator.');
  const body = await shrink(file);
  if (!navigator.onLine) throw new PhotoConnectionError('No internet connection. The photo was not saved.');

  const safePool = String(poolId).replace(/[^a-z0-9_-]+/gi, '_');
  const name = `${stageId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
  const objRef = ref(getStorage(app), `grn/qc_${safePool}/${name}`);
  const task = uploadBytesResumable(objRef, body, { contentType: 'image/jpeg' });
  // The SDK keeps retrying for 10 minutes; an inspector on the floor should hear much sooner.
  const timer = setTimeout(() => task.cancel(), UPLOAD_TIMEOUT_MS);
  try {
    await task;
    return await getDownloadURL(objRef);
  } catch (e: any) {
    console.error('[qcPhotos] upload failed', e);
    const code = String(e?.code || '');
    if (code === 'storage/canceled' || code === 'storage/retry-limit-exceeded') {
      throw new PhotoConnectionError('The connection is too weak. The photo was not saved.');
    }
    if (code === 'storage/unauthorized' || code === 'storage/unauthenticated') {
      throw new Error('Photo storage refused the picture. Please tell the ERP administrator.');
    }
    throw new Error('The photo was not saved. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}

/** Best effort: removes a photo the inspector took off before deciding. */
export async function deleteQcPhoto(url: string): Promise<void> {
  try {
    if (!isEmbedded(url)) await deleteObject(ref(getStorage(app), url));
  } catch (e) {
    console.warn('[qcPhotos] could not delete stored photo', e);
  }
}

/** Every photo kept on one stage check or one activity entry, without repeats. */
export function photosOf(entry?: Pick<StageHistory | ActivityLog, 'inspectorPicture' | 'photos'> & Partial<Pick<StageHistory, 'checklistResult'>> | null): QcPhoto[] {
  if (!entry) return [];
  const all: QcPhoto[] = [
    ...(entry.inspectorPicture ? [{ url: entry.inspectorPicture }] : []),
    ...(entry.photos || []),
    ...(entry.checklistResult?.items || []).filter(i => i.photoUrl).map(i => ({ url: i.photoUrl!, label: i.note })),
  ];
  const seen = new Set<string>();
  return all.filter(p => !!p?.url && !seen.has(p.url) && !!seen.add(p.url));
}

// ── Records made before photos had their own storage ────────────────────────

/**
 * Older versions put the whole picture inside the pool. Such a pool is refused by Firestore and
 * would block the retry queue of that device forever, so move its pictures to Storage first.
 * Throws PhotoConnectionError when offline (keep the record and retry later).
 */
export async function moveEmbeddedPhotos<T extends { id: string; stageHistory?: any }>(record: T): Promise<T> {
  if (!record.stageHistory || JSON.stringify(record).length <= SAFE_DOC_CHARS) return record;
  const walk = async (value: any): Promise<any> => {
    if (isEmbedded(value)) {
      try {
        const blob = await (await fetch(value)).blob();
        return await uploadQcPhoto(blob, record.id, 'older');
      } catch (e) {
        if (e instanceof PhotoConnectionError) throw e;
        console.warn('[qcPhotos] an old embedded photo could not be stored and was left out', e);
        return undefined;
      }
    }
    if (Array.isArray(value)) return Promise.all(value.map(walk));
    if (value && typeof value === 'object') {
      return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await walk(v)] as const)));
    }
    return value;
  };
  return { ...record, stageHistory: await walk(record.stageHistory) };   // drawings are left alone
}

/** Takes embedded pictures out of an activity list, only when the list is too big to be saved with them. */
export function fitLogs(logs: any[]): any[] {
  if (JSON.stringify(logs).length <= SAFE_DOC_CHARS) return logs;
  return logs.map(l => (isEmbedded(l?.inspectorPicture) ? { ...l, inspectorPicture: undefined } : l));
}
