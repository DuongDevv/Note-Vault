import { create } from "zustand";

const STORAGE_KEY_ACCOUNT_SECRET = "nv_account_secret_key";
const AUTO_LOCK_DURATION_MS = 300_000; // 5 minutes

export type TimerHandle = number;

interface VaultState {
  isUnlocked: boolean;
  vmk: CryptoKey | null;
  accountSecretKeyHex: string | null;
  autoLockTimerId: TimerHandle | null;

  initAccountSecret: () => void;
  setAccountSecretKey: (keyHex: string) => void;
  unlock: (vmk: CryptoKey) => void;
  lock: () => void;
  resetTimer: () => void;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  isUnlocked: false,
  vmk: null,
  accountSecretKeyHex: null,
  autoLockTimerId: null,

  initAccountSecret: () => {
    if (typeof window === "undefined") return;
    const stored = localStorage.getItem(STORAGE_KEY_ACCOUNT_SECRET);
    if (stored) {
      set({ accountSecretKeyHex: stored });
    }
    void navigator.storage.persist();
  },

  setAccountSecretKey: (keyHex: string) => {
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY_ACCOUNT_SECRET, keyHex);
      void navigator.storage.persist();
    }
    set({ accountSecretKeyHex: keyHex });
  },

  unlock: (vmk: CryptoKey) => {
    clearTimeout(get().autoLockTimerId ?? undefined);

    const timerId = window.setTimeout(() => {
      get().lock();
    }, AUTO_LOCK_DURATION_MS);

    set({
      vmk,
      isUnlocked: true,
      autoLockTimerId: timerId,
    });
  },

  lock: () => {
    clearTimeout(get().autoLockTimerId ?? undefined);
    // Clean memory purge
    set({
      vmk: null,
      isUnlocked: false,
      autoLockTimerId: null,
    });
  },

  resetTimer: () => {
    const { isUnlocked, autoLockTimerId, lock } = get();
    if (!isUnlocked) return;

    clearTimeout(autoLockTimerId ?? undefined);

    const newTimer = window.setTimeout(() => {
      lock();
    }, AUTO_LOCK_DURATION_MS);

    set({ autoLockTimerId: newTimer });
  },
}));
