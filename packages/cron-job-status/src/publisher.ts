import type { createLockChannel } from "@homarr/redis";

import type { TaskStatus } from ".";
import { createCronJobStatusChannel, getCronJobStatusChannelName } from ".";

type Publication = "running" | "success" | "error";

function createStatus(name: string, publication: Publication, previous: TaskStatus | null): TaskStatus {
  if (publication === "running") {
    return {
      name,
      lastExecutionStatus: previous?.lastExecutionStatus ?? null,
      lastExecutionTimestamp: new Date().toISOString(),
      status: "running",
    };
  }

  return {
    name,
    lastExecutionStatus: publication,
    lastExecutionTimestamp: previous?.lastExecutionTimestamp ?? new Date().toISOString(),
    status: "idle",
  };
}

export async function publishLockOwnedStatusAsync(
  name: string,
  lock: Pick<ReturnType<typeof createLockChannel>, "publishPersistentIfOwnedAsync">,
  token: string,
  publication: Publication,
) {
  return await lock.publishPersistentIfOwnedAsync<TaskStatus>(token, getCronJobStatusChannelName(name), (previous) =>
    createStatus(name, publication, previous),
  );
}

async function publishStatusAsync(name: string, publication: Publication) {
  const channel = createCronJobStatusChannel(name);
  const previous = await channel.getLastDataAsync();
  await channel.publishAsync(createStatus(name, publication, previous));
}

export const beforeCallbackAsync = (name: string) => publishStatusAsync(name, "running");
export const onCallbackSuccessAsync = (name: string) => publishStatusAsync(name, "success");
export const onCallbackErrorAsync = (name: string, _error: unknown) => publishStatusAsync(name, "error");
