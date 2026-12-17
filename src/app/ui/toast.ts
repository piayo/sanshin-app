/**
 * 画面下部に出す短いお知らせ（オフライン準備完了・更新あり）。
 * role="status" の領域に入れるので、スクリーンリーダーにも読み上げられる。
 */
export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

export interface ToastOptions {
  readonly action?: ToastAction;
  /** 自動で消すまでのミリ秒。0 なら消さない */
  readonly timeout?: number;
}

export function showToast(
  region: HTMLElement,
  message: string,
  options: ToastOptions = {},
): () => void {
  const doc = region.ownerDocument;
  const view = doc.defaultView;
  const toast = doc.createElement('div');
  toast.className = 'toast';
  const text = doc.createElement('p');
  text.className = 'toast__text';
  text.textContent = message;
  toast.append(text);

  let timer: number | undefined;
  const dismiss = (): void => {
    if (timer !== undefined) view?.clearTimeout(timer);
    toast.remove();
  };

  if (options.action) {
    const { label, run } = options.action;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'toast__action';
    button.textContent = label;
    button.addEventListener('click', () => {
      dismiss();
      run();
    });
    toast.append(button);
  }
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'toast__close';
  close.setAttribute('aria-label', '閉じる');
  close.textContent = '×';
  close.addEventListener('click', dismiss);
  toast.append(close);

  region.append(toast);
  const timeout = options.timeout ?? 6000;
  if (timeout > 0) timer = view?.setTimeout(dismiss, timeout);
  return dismiss;
}
