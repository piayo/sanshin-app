/**
 * 設定の保存。localStorage はプライベートブラウズや容量超過、ストレージ無効化で
 * 例外を投げることがあるため、失敗しても動作を止めない。
 */
import { DEFAULT_TUNING, isTuningId, type TuningId } from '../music/tunings.ts';

export const TUNING_KEY = 'sanshin:tuning';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadTuning(store: StorageLike | null = storage()): TuningId {
  try {
    const value = store?.getItem(TUNING_KEY);
    return isTuningId(value) ? value : DEFAULT_TUNING;
  } catch {
    return DEFAULT_TUNING;
  }
}

export function saveTuning(tuning: TuningId, store: StorageLike | null = storage()): boolean {
  try {
    store?.setItem(TUNING_KEY, tuning);
    return store !== null;
  } catch {
    return false;
  }
}
