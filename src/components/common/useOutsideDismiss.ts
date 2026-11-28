import { useEffect, useRef, type RefObject } from 'react';

interface OutsideDismissOptions {
  triggers?: readonly RefObject<HTMLElement | null>[];
}

export function useOutsideDismiss(
  open: boolean,
  boundary: RefObject<HTMLElement | null>,
  onClose: () => void,
  { triggers = [] }: OutsideDismissOptions = {},
) {
  const latest = useRef({ onClose, triggers });
  latest.current = { onClose, triggers };

  useEffect(() => {
    if (!open) return;
    let pointerTarget: EventTarget | null = null;
    const isInside = (event: Event) => {
      const panel = boundary.current;
      const target = event.target;
      if (!panel || !(target instanceof Node)) return true;
      const path = event.composedPath();
      if (panel.contains(target) || path.includes(panel)) return true;
      if (latest.current.triggers.some(trigger => trigger.current?.contains(target))) return true;

      const frame = panel.closest('.tw-widget');
      if (frame && target instanceof Element && target.closest('[data-widget-settings-trigger]')
        && frame === target.closest('.tw-widget')) return true;

      if (target instanceof Element && panel.id && target.closest('[aria-controls]')
        ?.getAttribute('aria-controls')?.split(/\s+/).includes(panel.id)) return true;

      const roots: Element[] = [panel];
      const visited = new Set<Element>(roots);
      for (const root of roots) {
        for (const control of root.querySelectorAll('[aria-controls], [aria-owns]')) {
          const ids = `${control.getAttribute('aria-controls') ?? ''} ${control.getAttribute('aria-owns') ?? ''}`.trim().split(/\s+/);
          for (const id of ids) {
            const owned = document.getElementById(id);
            if (!owned || visited.has(owned)) continue;
            if (owned.contains(target) || path.includes(owned)) return true;
            visited.add(owned);
            roots.push(owned);
          }
        }
      }
      const activeDialog = document.activeElement?.closest('[role="dialog"], [role="menu"], [role="listbox"]');
      return !!activeDialog && !panel.contains(activeDialog) && activeDialog.contains(target);
    };
    const onPointer = (event: PointerEvent) => {
      pointerTarget = event.target;
      if (!isInside(event)) latest.current.onClose();
    };
    const onClick = (event: MouseEvent) => {
      if (event.target === pointerTarget) return;
      if (!isInside(event)) latest.current.onClose();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [open, boundary]);
}
