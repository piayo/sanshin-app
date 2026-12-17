// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TUNING, TUNING_IDS } from '../../src/app/music/tunings.ts';
import { loadTuning, saveTuning, TUNING_KEY } from '../../src/app/ui/storage.ts';

type StorageLike = Parameters<typeof loadTuning>[0] & object;

/** Map で中身を持つだけの Storage もどき */
function memoryStore(
  initial: Record<string, string> = {},
): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn<(key: string) => string | null>((key) => data.get(key) ?? null),
    setItem: vi.fn<(key: string, value: string) => void>((key, value) => {
      data.set(key, value);
    }),
  };
}

/** 読み書きのたびに例外を投げる（プライベートブラウズ・容量超過など） */
function throwingStore(): StorageLike {
  return {
    getItem: vi.fn<(key: string) => string | null>(() => {
      throw new DOMException('denied', 'SecurityError');
    }),
    setItem: vi.fn<(key: string, value: string) => void>(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    }),
  };
}

it('保存キーは名前空間付きの固定値', () => {
  expect(TUNING_KEY).toBe('sanshin:tuning');
});

describe('loadTuning', () => {
  it.each(TUNING_IDS)('保存されている %s を返す', (id) => {
    expect(loadTuning(memoryStore({ [TUNING_KEY]: id }))).toBe(id);
  });

  it('何も保存されていなければ既定の調子', () => {
    const store = memoryStore();
    expect(loadTuning(store)).toBe(DEFAULT_TUNING);
    expect(store.getItem).toHaveBeenCalledWith(TUNING_KEY);
  });

  it.each(['', 'HON', 'hon ', 'unknown', 'toString', '__proto__', 'null', '0', '{"id":"hon"}'])(
    '不正な値 %j は既定の調子にする',
    (value) => {
      expect(loadTuning(memoryStore({ [TUNING_KEY]: value }))).toBe(DEFAULT_TUNING);
    },
  );

  it('getItem が例外を投げても既定の調子にする', () => {
    expect(loadTuning(throwingStore())).toBe(DEFAULT_TUNING);
  });

  it('ストレージがない（null）ときは既定の調子', () => {
    expect(loadTuning(null)).toBe(DEFAULT_TUNING);
  });
});

describe('saveTuning', () => {
  it('保存して true を返す', () => {
    const store = memoryStore();
    expect(saveTuning('niage', store)).toBe(true);
    expect(store.setItem).toHaveBeenCalledWith(TUNING_KEY, 'niage');
    expect(loadTuning(store)).toBe('niage');
  });

  it('setItem が例外を投げたら false を返し、例外を外に出さない', () => {
    const store = throwingStore();
    expect(() => saveTuning('hon', store)).not.toThrow();
    expect(saveTuning('hon', store)).toBe(false);
  });

  it('ストレージがない（null）ときは false', () => {
    expect(saveTuning('hon', null)).toBe(false);
  });
});

describe('引数を省略したとき（globalThis.localStorage を使う）', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    // vi.stubGlobal の後始末より先に走るので、差し替え中でも落ちないようにする
    globalThis.localStorage?.clear();
  });

  it('localStorage に保存し、読み戻せる', () => {
    expect(loadTuning()).toBe(DEFAULT_TUNING);
    expect(saveTuning('sansage')).toBe(true);
    expect(localStorage.getItem(TUNING_KEY)).toBe('sansage');
    expect(loadTuning()).toBe('sansage');
  });

  it('localStorage が使えない環境（undefined）でも動く', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadTuning()).toBe(DEFAULT_TUNING);
    expect(saveTuning('hon')).toBe(false);
  });

  it('localStorage へのアクセス自体が例外を投げても動く（ストレージ無効化）', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      expect(loadTuning()).toBe(DEFAULT_TUNING);
      expect(saveTuning('hon')).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
