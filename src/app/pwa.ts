/**
 * Service Worker の登録と、更新・オフライン準備完了の通知。
 *
 * - 更新は「prompt」方式: 新しい版を取得しても勝手に切り替えず、利用者が「更新」を押したときに
 *   切り替える（演奏中に突然再読み込みされないように）。
 * - 登録はページの読み込み完了後に行う（初回表示と音源の取得を、プリキャッシュの取得と競合させない）。
 */
import { registerSW } from 'virtual:pwa-register';
import { showToast } from './ui/toast.ts';

/** 開きっぱなしの PWA のために、この間隔で更新を確認する */
const UPDATE_INTERVAL_MS = 60 * 60 * 1000;

export function setupPwa(region: HTMLElement): void {
  if (!('serviceWorker' in navigator)) return;

  /** 表示中の「更新があります」を消す関数（重ねて出さないため） */
  let dismissUpdate: (() => void) | null = null;
  const updateSW = registerSW({
    immediate: false,
    onNeedRefresh() {
      dismissUpdate?.();
      dismissUpdate = showToast(region, '新しいバージョンがあります。', {
        timeout: 0,
        action: { label: '更新', run: () => void updateSW(true) },
      });
    },
    onOfflineReady() {
      showToast(region, 'オフラインでも演奏できるようになりました。');
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      let lastCheck = Date.now();
      const check = (): void => {
        if (!navigator.onLine || registration.installing !== null) return;
        lastCheck = Date.now();
        registration.update().catch(() => {
          // ネットワークの一時的な失敗は次回に再試行する
        });
      };
      setInterval(check, UPDATE_INTERVAL_MS);
      // スマホでは setInterval がスリープ中に止まるため、画面に戻ったときにも確認する
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastCheck > UPDATE_INTERVAL_MS) {
          check();
        }
      });
    },
    onRegisterError(error: unknown) {
      console.warn('Service Worker を登録できませんでした', error);
    },
  });

  setupPersistentStorage();
}

/**
 * ストレージの永続化を求める。認められると、容量が逼迫してもブラウザがキャッシュを消さなくなる
 * （iOS Safari はしばらく使わないサイトのデータを消すため、オフライン利用に効く）。
 *
 * 初回訪問で求めても Chrome はほぼ拒否し、Firefox は頼んでもいない許可ダイアログを出しうるので、
 * インストール済み（standalone）で起動したときと、インストールした直後にだけ求める。
 */
function setupPersistentStorage(): void {
  const storage = navigator.storage;
  if (!storage?.persist || !storage.persisted) return;
  const request = (): void => {
    storage
      .persisted()
      .then((persisted) => (persisted ? true : storage.persist()))
      .catch(() => {
        // 非対応・拒否でも動作に支障はない
      });
  };
  if (window.matchMedia?.('(display-mode: standalone)').matches) request();
  window.addEventListener('appinstalled', request, { once: true });
}
