import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export function PhotoLightbox({ src, alt, title, onClose }) {
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !src) return undefined;
    returnFocusRef.current = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      const target = returnFocusRef.current;
      if (target && typeof target.focus === 'function') target.focus();
    };
  }, [src]);

  if (!src) return null;

  const handleBackdropClick = (e) => {
    if (e.target === dialogRef.current) onClose?.();
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label={title ? `Foto laporan: ${title}` : 'Foto laporan'}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={handleBackdropClick}
      className="m-auto w-[calc(100%-1.5rem)] max-w-5xl max-h-[calc(100dvh-1.5rem)] overflow-hidden rounded-[14px] border border-[var(--line)] bg-[var(--surface)] p-0 text-[var(--ink)] shadow-xl backdrop:bg-slate-950/80"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-[var(--line)]">
        <p className="min-w-0 truncate text-sm font-bold">{title || 'Foto laporan'}</p>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Tutup foto"
          className="btn btn-ghost w-11 min-h-[44px] px-0 cursor-pointer"
        >
          <svg className="w-5 h-5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="flex items-center justify-center bg-slate-950">
        <img
          src={src}
          alt={alt || 'Foto laporan'}
          className="max-h-[calc(100dvh-6rem)] w-auto max-w-full object-contain"
        />
      </div>
    </dialog>,
    document.body
  );
}
