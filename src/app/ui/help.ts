/**
 * 「遊び方」ダイアログの開閉。<dialog> の showModal() を使うので、フォーカスの閉じ込めや
 * Esc での閉じる操作はブラウザに任せられる。
 */
export function setupHelp(doc: Document): void {
  const dialog = doc.querySelector<HTMLDialogElement>('[data-help]');
  const open = doc.querySelector<HTMLButtonElement>('[data-help-open]');
  if (!dialog || !open || typeof dialog.showModal !== 'function') return;

  open.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', (event) => {
    // 背景（ダイアログ本体の外側）のクリックで閉じる。スクロールバーのクリックも target が
    // dialog になるため、位置がダイアログの矩形の外かどうかで判定する
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) dialog.close();
  });
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-help-close]')) {
    button.addEventListener('click', () => dialog.close());
  }
  dialog.addEventListener('close', () => open.focus());
}
