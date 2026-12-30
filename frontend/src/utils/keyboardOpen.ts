import { useEffect, useState } from 'react';

/**
 * 폰 키보드가 올라와 있는지(2026-12-30).
 *
 * 안드로이드 앱은 키보드가 뜨면 **화면(innerHeight) 자체가 줄어든다** — 그래서 bottom:0 인 하단 탭이 키보드 위로 따라 올라와
 * 입력하는 화면이 좁아졌다. 아이폰은 화면은 그대로고 보이는 영역(visualViewport)만 줄어든다.
 * 둘 다 잡으려고 「키보드 없을 때의 높이」를 기억해 두고, 글자 칸에 커서가 있으면서 보이는 높이가 그보다 크게 줄었는지로 본다.
 * (커서 조건이 없으면 창 크기를 줄이거나 화면을 나눠 쓸 때도 키보드로 오해한다. 주소창이 접히는 정도는 150px 보다 작다.)
 */
const MIN_KEYBOARD_PX = 150;
const NON_TEXT_INPUT = /^(button|checkbox|radio|range|file|submit|reset|color|image)$/;

let fullWidth = 0;
let fullHeight = 0;

function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !NON_TEXT_INPUT.test((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.isContentEditable;
}

function detect(): boolean {
  // 가로로 돌리면 높이 기준을 새로 잡는다.
  if (window.innerWidth !== fullWidth) { fullWidth = window.innerWidth; fullHeight = 0; }
  fullHeight = Math.max(fullHeight, window.innerHeight);
  const vv = window.visualViewport;
  const visible = vv ? Math.min(window.innerHeight, vv.height * vv.scale) : window.innerHeight;
  return isTyping() && fullHeight - visible > MIN_KEYBOARD_PX;
}

export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const update = () => setOpen(detect());
    update();
    const vv = window.visualViewport;
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    vv?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      vv?.removeEventListener('resize', update);
    };
  }, []);
  return open;
}
