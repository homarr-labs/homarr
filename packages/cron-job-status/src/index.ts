import { createSubPubChannel } from "@homarr/redis";

export interface TaskStatus {
  name: string;
  status: "running" | "idle";
  lastExecutionTimestamp: string;
  lastExecutionStatus: "success" | "error" | null;
}

export const getCronJobStatusChannelName = (name: string) => `cron-job-status:${name}`;
export const createCronJobStatusChannel = (name: string) =>
  createSubPubChannel<TaskStatus>(getCronJobStatusChannelName(name));
