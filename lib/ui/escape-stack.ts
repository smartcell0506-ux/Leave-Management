/**
 * Shared LIFO Escape-key stack for stacked modals, drawers, popovers, and dropdowns.
 * Ensures pressing Escape closes ONLY the topmost open overlay instead of cascading
 * through underlying modals/drawers.
 */

type EscapeEntry = {
  id: symbol;
  handler: () => void;
};

const escapeStack: EscapeEntry[] = [];
let listenerAttached = false;

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || escapeStack.length === 0) return;
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return;
  e.preventDefault();
  top.handler();
}

export function registerEscapeHandler(handler: () => void): () => void {
  const id = Symbol('escape-entry');
  escapeStack.push({ id, handler });

  if (typeof window !== 'undefined' && !listenerAttached) {
    window.addEventListener('keydown', handleGlobalKeyDown, true);
    listenerAttached = true;
  }

  return () => {
    const idx = escapeStack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      escapeStack.splice(idx, 1);
    }
    if (
      typeof window !== 'undefined' &&
      escapeStack.length === 0 &&
      listenerAttached
    ) {
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
      listenerAttached = false;
    }
  };
}
