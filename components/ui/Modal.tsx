'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  closeOnBackdrop = true,
  children,
}: ModalProps) {
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot
  );
  const onCloseRef = useRef(onClose);
  const mouseDownOnBackdropRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const currentCount = Number(html.dataset.modalLockCount || '0');
    html.dataset.modalLockCount = String(currentCount + 1);
    document.body.style.overflow = 'hidden';

    const removeEsc = registerEscapeHandler(() => onCloseRef.current());
    return () => {
      removeEsc();
      const nextCount = Math.max(0, Number(html.dataset.modalLockCount || '1') - 1);
      html.dataset.modalLockCount = String(nextCount);
      if (nextCount === 0) {
        document.body.style.overflow = '';
      }
    };
  }, [open]);

  if (!open || !isMounted) return null;

  return createPortal(
    <div
      className="sp-modal-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-2.5 backdrop-blur-[1px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        mouseDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (
          closeOnBackdrop &&
          mouseDownOnBackdropRef.current &&
          e.target === e.currentTarget
        ) {
          onCloseRef.current();
        }
        mouseDownOnBackdropRef.current = false;
      }}
    >
      <div
        className={`sp-modal-panel flex max-h-[90dvh] w-[95vw] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl sm:w-full ${maxWidthClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex shrink-0 items-start justify-between border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 pr-3">
            <h2 id="modal-title" className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
