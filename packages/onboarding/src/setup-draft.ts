import { useSessionStorage } from "@mantine/hooks";

const setupDraftKeyPrefix = "homarr-setup-draft:";

// Keeps a setup choice across a page reload in the same tab. Do not use it for secrets.
export const useSetupDraftValue = <TValue>(name: string, defaultValue: TValue) =>
  useSessionStorage<TValue>({ key: `${setupDraftKeyPrefix}${name}`, defaultValue });

export const clearSetupDraft = () => {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(setupDraftKeyPrefix)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Session storage is unavailable, so there is no draft to clear.
  }
};
