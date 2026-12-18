import { useSessionStorage } from "@mantine/hooks";
import { z } from "zod/v4";

import { themeIds } from "@homarr/definitions";
import { supportedLanguages } from "@homarr/translation/languages";

import type { OnboardingEnvironment } from "./types";

const setupDraftKeyPrefix = "homarr-setup-draft:";

const setupDraftSchema = z.object({
  analyticsEnabled: z.boolean(),
  locale: z.enum(supportedLanguages),
  themeId: z.enum(themeIds),
  board: z.object({
    id: z.string().nullable(),
    name: z.string(),
    columnCount: z.number().int().min(8).max(24),
    leftSidebar: z.boolean(),
    rightSidebar: z.boolean(),
  }),
});

type SetupDraft = z.infer<typeof setupDraftSchema>;
const fields: { [K in keyof SetupDraft]: z.ZodType<SetupDraft[K]> } = setupDraftSchema.shape;

export const useSetupDraftValue = <K extends keyof SetupDraft>(name: K, defaultValue: SetupDraft[K]) =>
  useSessionStorage<SetupDraft[K]>({
    key: `${setupDraftKeyPrefix}${name}`,
    defaultValue,
    deserialize: (value) => {
      if (!value) return defaultValue;
      try {
        return fields[name].parse(JSON.parse(value));
      } catch {
        return defaultValue;
      }
    },
  });

export const useSetupBoardDraft = ({ initialBoard, availableBoards }: OnboardingEnvironment) => {
  const target = initialBoard ?? (availableBoards.length === 1 ? availableBoards[0] : null);
  const defaults = {
    id: target?.id ?? null,
    name: target?.name ?? "dashboard",
    columnCount: 10,
    leftSidebar: false,
    rightSidebar: false,
  };
  const [draft, setDraft] = useSetupDraftValue("board", defaults);
  const available = draft.id === defaults.id || availableBoards.some((board) => board.id === draft.id);
  const board = available ? draft : defaults;
  const updateBoard = (changes: Partial<SetupDraft["board"]>) => setDraft({ ...board, ...changes });
  return { board, updateBoard };
};

export const clearSetupDraft = () => {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(setupDraftKeyPrefix)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Session storage is unavailable, so there is no draft to clear.
  }
};
