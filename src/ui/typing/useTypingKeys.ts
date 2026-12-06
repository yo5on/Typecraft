import { useEffect, useRef, useState } from 'preact/hooks';

export interface TypingKeyHandlers {
  /** A character key, Backspace, or "Dead" (a dead key from a non-US layout). */
  /** `shift`: the Shift key held, when exactly one is down. */
  onKey: (key: string, t: number, shift?: 'ShiftLeft' | 'ShiftRight') => void;
  onTab?: () => void;
  onEscape?: () => void;
}

/**
 * Captures typing keys for a typing surface while `active`.
 * Blocks the browser actions typing keys would trigger (Firefox quick find on ' and /, Space scrolling,
 * Backspace navigation, Tab focus moves). Ctrl/Cmd/Alt shortcuts are never blocked, and form fields are left alone.
 */
export function useTypingKeys(active: boolean, handlers: TypingKeyHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!active) return;
    // Which Shift keys are down, so capitals can be checked for the opposite-hand Shift.
    const held = new Set<string>();
    const onKeyUp = (e: KeyboardEvent) => held.delete(e.code);
    const onBlur = () => held.clear();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') held.add(e.code);
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el !== field && el?.closest('input, textarea, select, [contenteditable], dialog')) return;
      const h = ref.current;

      if (e.key === 'Escape') {
        if (h.onEscape) {
          e.preventDefault(); // stops the app-wide "Esc = back to menu"
          h.onEscape();
        }
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        if (!e.repeat) h.onTab?.();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Dead' || [...e.key].length === 1) {
        e.preventDefault();
        const shift =
          e.shiftKey && held.size === 1 ? ([...held][0] as 'ShiftLeft' | 'ShiftRight') : undefined;
        if (!e.repeat) h.onKey(e.key, e.timeStamp || performance.now(), shift);
      }
    };
    // Touch screens: a hidden field, focused on tap, opens the on-screen keyboard.
    // Android keyboards send keydown "Unidentified", so read what lands in the field instead.
    let field: HTMLTextAreaElement | null = null;
    let onTap: ((e: Event) => void) | null = null;
    let onTouchStart: ((e: Event) => void) | null = null;
    if (matchMedia('(pointer: coarse)').matches) {
      const f = (field = document.createElement('textarea'));
      f.setAttribute('aria-label', 'Typing input');
      f.setAttribute('autocapitalize', 'off');
      f.setAttribute('autocorrect', 'off');
      f.setAttribute('autocomplete', 'off');
      f.spellcheck = false;
      // 16px stops iOS zooming in on focus.
      f.style.cssText =
        'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;resize:none';
      const SENTINEL = ' '; // lets Backspace fire an input event on an otherwise empty field
      f.value = SENTINEL;
      f.addEventListener('input', (e) => {
        const v = f.value;
        f.value = SENTINEL;
        const t = e.timeStamp || performance.now();
        if (v.length < SENTINEL.length) ref.current.onKey('Backspace', t);
        else for (const ch of v.slice(SENTINEL.length)) if (ch !== '\n') ref.current.onKey(ch, t);
      });
      document.body.append(f);
      f.addEventListener('focus', () => setFocused(true));
      f.addEventListener('blur', () => setFocused(false));
      let start = { x: 0, y: 0 };
      onTouchStart = (e) => {
        const p = (e as TouchEvent).changedTouches[0];
        if (p) start = { x: p.clientX, y: p.clientY };
      };
      onTap = (e) => {
        if ((e.target as HTMLElement | null)?.closest('button, a, input, textarea, select, dialog')) return;
        const p = (e as TouchEvent).changedTouches[0];
        if (p && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) return; // a scroll, not a tap
        // The tap's own mouse events would move focus off the field again.
        e.preventDefault();
        // Android keeps the field focused after its keyboard is dismissed; refocusing brings the keyboard back.
        f.blur();
        f.focus();
      };
      // touchend, not click: iOS fires no click for a tap on plain text or a canvas.
      addEventListener('touchstart', onTouchStart, { passive: true });
      addEventListener('touchend', onTap);
      f.focus();
    }
    // Capture phase, so this runs before the app-wide Esc handler.
    addEventListener('keydown', onKeyDown, { capture: true });
    addEventListener('keyup', onKeyUp, { capture: true });
    addEventListener('blur', onBlur);
    return () => {
      if (onTap) removeEventListener('touchend', onTap);
      if (onTouchStart) removeEventListener('touchstart', onTouchStart);
      field?.remove();
      setFocused(false);
      removeEventListener('keydown', onKeyDown, { capture: true });
      removeEventListener('keyup', onKeyUp, { capture: true });
      removeEventListener('blur', onBlur);
    };
  }, [active]);

  /** Touch screens only: true while the on-screen keyboard field is not focused, so the page can say "tap to type". */
  return active && !focused && matchMedia('(pointer: coarse)').matches;
}
