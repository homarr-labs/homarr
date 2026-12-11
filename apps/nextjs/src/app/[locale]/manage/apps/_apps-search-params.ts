import { z } from "zod/v4";

const positiveIntegerParam = z
  .string()
  .regex(/^[1-9]\d*$/u)
  .transform(Number);

export const appsSearchParamsSchema = z.object({
  search: z.string().optional(),
  pageSize: positiveIntegerParam.pipe(z.number().int().positive().max(100)).optional().catch(undefined),
  page: positiveIntegerParam.pipe(z.number().int().positive()).optional().catch(undefined),
});

export const createAppsSearchQuery = ({ search, pageSize, page }: z.output<typeof appsSearchParamsSchema>) => {
  const params = new URLSearchParams();

  if (page !== undefined) params.set("page", page.toString());
  if (search) params.set("search", search);
  if (pageSize !== undefined) params.set("pageSize", pageSize.toString());

  return params.size ? `?${params.toString()}` : "";
};
