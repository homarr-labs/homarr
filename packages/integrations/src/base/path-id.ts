import { z } from "zod/v4";

export const integrationPathIdSchema = z.string().regex(/^[A-Za-z0-9_-]+$/);

export const encodeIntegrationPathId = (id: string) => encodeURIComponent(integrationPathIdSchema.parse(id));
