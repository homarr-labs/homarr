import { z } from "zod/v4";

const maxDockerTagLength = 128;

export const releaseVersionFilterSchema = z.object({
  prefix: z.string().optional(),
  precision: z
    .number()
    .int()
    .min(0)
    .max(maxDockerTagLength / 2),
  suffix: z.string().optional(),
});

export type ReleasesVersionFilter = z.infer<typeof releaseVersionFilterSchema>;

const escapeForRegEx = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const formatVersionFilterRegex = (versionFilter: ReleasesVersionFilter | undefined) => {
  if (!versionFilter) return undefined;
  const parsed = releaseVersionFilterSchema.safeParse(versionFilter);
  if (!parsed.success) return undefined;

  const { prefix = "", precision, suffix = "" } = parsed.data;
  const pattern = "[0-9]+\\.".repeat(precision).slice(0, -2);
  return `^${escapeForRegEx(prefix)}${pattern}${escapeForRegEx(suffix)}$`;
};
