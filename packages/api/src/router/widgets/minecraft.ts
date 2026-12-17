import { z } from "zod/v4";

import {
  minecraftServerHistoryRequestHandler,
  minecraftServerStatusProviders,
  minecraftServerStatusRequestHandler,
} from "@homarr/request-handler/minecraft-server-status";

import { createTRPCRouter, publicProcedure } from "../../trpc";

const serverInputSchema = z.object({
  domain: z.string().nonempty(),
  isBedrockServer: z.boolean(),
});
const serverStatusInputSchema = serverInputSchema.extend({
  provider: z.enum(minecraftServerStatusProviders).default("mcsrvstat"),
});
export const minecraftRouter = createTRPCRouter({
  getServerStatus: publicProcedure.input(serverStatusInputSchema).query(async ({ input }) => {
    const innerHandler = minecraftServerStatusRequestHandler.handler({
      isBedrockServer: input.isBedrockServer,
      domain: input.domain,
      provider: input.provider,
    });
    return await innerHandler.getDataAsync();
  }),
  getServerHistory: publicProcedure.input(serverInputSchema).query(async ({ input }) => {
    const innerHandler = minecraftServerHistoryRequestHandler.handler({
      isBedrockServer: input.isBedrockServer,
      domain: input.domain,
    });
    return await innerHandler.getDataAsync();
  }),
});
