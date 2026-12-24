import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ChevronLeft, ChevronRight, ImageOff, Loader2, X } from 'lucide-react';
import type { QcPhoto } from '../types';
import { deleteQcPhoto, uploadQcPhoto } from '../lib/qcPhotos';

// ── Small pictures that open full screen on a tap ───────────────────────────
export const PhotoThumbs: React.FC<{ photos: QcPhoto[]; className?: string }> = ({ photos, className = '' }) => {
  const [open, setOpen] = useState<number | null>(null);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  if (photos.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {photos.map((p, i) => (
        <button
          key={p.url}
          type="button"
          onClick={e => { e.stopPropagation(); setOpen(i); }}
          aria-label={p.label ? `Open photo: ${p.label}` : 'Open photo'}
          title={p.label || 'Open photo'}
          className="h-16 w-16 shrink-0 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center cursor-pointer hover:border-primary-600"
        >
          {broken[p.url]
            ? <ImageOff className="h-5 w-5 text-slate-400" />
            : <img src={p.url} alt="" loading="lazy" onError={() => setBroken(b => ({ ...b, [p.url]: true }))} className="h-full w-full object-cover" referrerPolicy="no-referrer" />}
        </button>
      ))}
      {open !== null && photos[open] && <PhotoViewer photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
};

const PhotoViewer: React.FC<{ photos: QcPhoto[]; index: number; onIndex: (i: number) => void; onClose: () => void }> = ({ photos, index, onIndex, onClose }) => {
  const [failed, setFailed] = useState(false);
  const photo = photos[index];
  const step = (d: number) => onIndex((index + d + photos.length) % photos.length);
  useEffect(() => { setFailed(false); }, [photo.url]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const round = 'absolute p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white cursor-pointer';
  // stopPropagation: React sends clicks through the portal to the card the thumbnail sits in.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Photo" onClick={e => { e.stopPropagation(); onClose(); }}
      className="fixed inset-0 z-[200] bg-black/85 flex flex-col items-center justify-center gap-3 p-4">
      {failed
        ? <p className="text-white text-sm">This photo could not be loaded. Check the connection and try again.</p>
        : <img src={photo.url} alt={photo.label || 'Quality photo'} onError={() => setFailed(true)} onClick={e => e.stopPropagation()} className="max-h-[82vh] max-w-full object-contain rounded-lg" referrerPolicy="no-referrer" />}
      {(photo.label || photos.length > 1) && (
        <p className="text-white text-sm text-center max-w-xl">
          {photo.label}{photo.label && photos.length > 1 ? ' · ' : ''}{photos.length > 1 ? `${index + 1} of ${photos.length}` : ''}
        </p>
      )}
      <button type="button" aria-label="Close photo" onClick={onClose} className={`${round} top-4 right-4`}><X className="h-5 w-5" /></button>
      {photos.length > 1 && (
        <>
          <button type="button" aria-label="Previous photo" onClick={e => { e.stopPropagation(); step(-1); }} className={`${round} left-3 top-1/2`}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" aria-label="Next photo" onClick={e => { e.stopPropagation(); step(1); }} className={`${round} right-3 top-1/2`}><ChevronRight className="h-5 w-5" /></button>
        </>
      )}
    </div>,
    document.body,
  );
};

// ── Take or choose a photo; it is stored straight away ──────────────────────
interface InputProps {
  value?: string | null;                 // link of the stored photo
  onChange: (url: string | null) => void;
  onBusy: (delta: 1 | -1) => void;       // lets the page hold Approve / Reject until the photo is stored
  poolId: string;
  stageId: string;
  label: string;
  camera?: boolean;                      // open the phone camera directly
}

export const QcPhotoInput: React.FC<InputProps> = ({ value, onChange, onBusy, poolId, stageId, label, camera }) => {
  const [preview, setPreview] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ file: File; message: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const send = async (file: File) => {
    setFailed(null);
    setPreview(URL.createObjectURL(file));
    onBusy(1);
    try {
      const url = await uploadQcPhoto(file, poolId, stageId);
      // The inspector went to another pool meanwhile: this photo must not land there.
      if (mounted.current) onChange(url); else deleteQcPhoto(url);
    } catch (e: any) {
      if (mounted.current) setFailed({ file, message: e?.message || 'The photo was not saved. Please try again.' });
    } finally {
      onBusy(-1);
      if (mounted.current) setPreview(null);
    }
  };

  if (preview) {
    return (
      <div className="flex items-center gap-3 text-xs text-slate-600" role="status">
        <img src={preview} alt="" className="h-16 w-16 object-cover rounded-lg border border-slate-200 opacity-60" />
        <Loader2 className="h-4 w-4 animate-spin" /> Saving photo...
      </div>
    );
  }
  if (value) {
    return (
      <div className="flex items-center gap-3">
        <PhotoThumbs photos={[{ url: value }]} />
        <div className="text-xs">
          <p className="font-semibold text-emerald-700">Photo saved</p>
          <button type="button" onClick={() => { deleteQcPhoto(value); onChange(null); }} className="text-slate-500 hover:text-rose-600 underline cursor-pointer">Remove</button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer focus-within:ring-2 focus-within:ring-primary-600">
        <Camera className="h-4 w-4" /> {label}
        <input type="file" accept="image/*" capture={camera ? 'environment' : undefined} className="sr-only"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f); }} />
      </label>
      {failed && (
        <p role="alert" className="text-xs text-rose-700">
          {failed.message}{' '}
          <button type="button" onClick={() => send(failed.file)} className="font-bold underline cursor-pointer">Try again</button>
        </p>
      )}
    </div>
  );
};
