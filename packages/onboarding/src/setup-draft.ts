import { useState } from "react";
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
  board: z
    .object({
      id: z.string().nullable(),
      explicitlySelected: z.boolean(),
      nameOverride: z.string().nullable(),
      columnCount: z.number().int().min(8).max(24),
      leftSidebar: z.boolean(),
      rightSidebar: z.boolean(),
    })
    .nullable(),
});

type SetupDraft = z.infer<typeof setupDraftSchema>;
const fields: { [K in keyof SetupDraft]: z.ZodType<SetupDraft[K]> } = setupDraftSchema.shape;

export const useSetupDraftValue = <K extends keyof SetupDraft>(name: K, defaultValue: SetupDraft[K]) => {
  const key = `${setupDraftKeyPrefix}${name}`;
  const [writeFailed, setWriteFailed] = useState(false);
  const [value, setValue] = useSessionStorage<SetupDraft[K]>({
    key,
    defaultValue,
    deserialize: (stored) => {
      if (!stored) return defaultValue;
      try {
        return fields[name].parse(JSON.parse(stored));
      } catch {
        return defaultValue;
      }
    },
  });
  const updateValue = (next: SetupDraft[K]) => {
    setValue(next);
    try {
      setWriteFailed(window.sessionStorage.getItem(key) !== JSON.stringify(next));
    } catch {
      setWriteFailed(true);
    }
  };
  return [value, updateValue, writeFailed] as const;
};

export const useSetupBoardDraft = ({ initialBoard, availableBoards }: OnboardingEnvironment) => {
  const [draft, setDraft, boardWriteFailed] = useSetupDraftValue("board", null);
  const target = initialBoard ?? (availableBoards.length === 1 ? availableBoards[0] : null);
  const selected = availableBoards.find((candidate) => draft?.explicitlySelected && candidate.id === draft.id);
  const defaults = {
    id: target?.id ?? null,
    explicitlySelected: false,
    nameOverride: null,
    columnCount: 10,
    leftSidebar: false,
    rightSidebar: false,
  };
  const board = draft && (selected || draft.id === defaults.id) ? draft : defaults;
  const defaultName = selected?.name ?? target?.name ?? "dashboard";
  const updateBoard = (changes: Partial<typeof board>) => setDraft({ ...board, ...changes });
  const setBoardName = (name: string) => updateBoard({ nameOverride: name === defaultName ? null : name });
  return { board, boardName: board.nameOverride ?? defaultName, setBoardName, updateBoard, boardWriteFailed };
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
