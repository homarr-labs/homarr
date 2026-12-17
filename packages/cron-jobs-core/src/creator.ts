import { Cron } from "croner";

import { Stopwatch } from "@homarr/common";
import type { MaybePromise } from "@homarr/common/types";
import { ErrorWithMetadata } from "@homarr/core/infrastructure/logs/error";

import type { Logger } from "./logger";
import type { ValidateCron } from "./validation";

export interface CreateCronJobCreatorOptions<TAllowedNames extends string> {
  beforeCallback?: (name: TAllowedNames) => MaybePromise<void>;
  onCallbackSuccess?: (name: TAllowedNames) => MaybePromise<void>;
  onCallbackError?: (name: TAllowedNames, error: unknown) => MaybePromise<void>;
  timezone?: string;
  logger: Logger;
}

interface CreateCronJobOptions {
  runOnStart?: boolean;
  preventManualExecution?: boolean;
  preventCustomInterval?: boolean;
  hidden?: boolean;
  expectedMaximumDurationInMillis?: number;
  beforeStart?: () => MaybePromise<void>;
}

type CronJobCallback = () => MaybePromise<void>;

interface CronJobExecution {
  runAsync: CronJobCallback;
  cleanupAsync?: CronJobCallback;
  status?: {
    onStartAsync: CronJobCallback;
    onSuccessAsync: CronJobCallback;
    onErrorAsync: (error: unknown) => MaybePromise<void>;
  };
}

const createCallback = <TAllowedNames extends string, TName extends TAllowedNames>(
  name: TName,
  defaultCronExpression: string,
  options: CreateCronJobOptions,
  creatorOptions: CreateCronJobCreatorOptions<TAllowedNames>,
) => {
  const expectedMaximumDurationInMillis = options.expectedMaximumDurationInMillis ?? 2500;
  return (callback: CronJobCallback | { prepareAsync: () => MaybePromise<CronJobExecution | null> }) => {
    const catchingCallbackAsync = async () => {
      let execution: CronJobExecution | null | undefined;
      try {
        if (typeof callback === "function") {
          execution = {
            runAsync: callback,
            status: {
              onStartAsync: () => creatorOptions.beforeCallback?.(name),
              onSuccessAsync: () => creatorOptions.onCallbackSuccess?.(name),
              onErrorAsync: (error) => creatorOptions.onCallbackError?.(name, error),
            },
          };
        } else {
          execution = await callback.prepareAsync();
        }
        if (!execution) return;

        creatorOptions.logger.logDebug("The callback of cron job started", {
          name,
        });
        const stopwatch = new Stopwatch();
        await execution.status?.onStartAsync();
        const beforeCallbackTook = stopwatch.getElapsedInHumanWords();
        await execution.runAsync();
        const callbackTook = stopwatch.getElapsedInHumanWords();
        creatorOptions.logger.logDebug("The callback of cron job succeeded", {
          name,
          beforeCallbackTook,
          callbackTook,
        });

        const durationInMillis = stopwatch.getElapsedInMilliseconds();
        if (durationInMillis > expectedMaximumDurationInMillis) {
          creatorOptions.logger.logWarning("The callback of cron job took longer than expected", {
            name,
            durationInMillis,
            expectedMaximumDurationInMillis,
          });
        }
        await execution.status?.onSuccessAsync();
      } catch (error) {
        creatorOptions.logger.logError(
          new ErrorWithMetadata(
            "The callback of cron job failed",
            {
              name,
            },
            { cause: error },
          ),
        );
        await execution?.status?.onErrorAsync(error);
      } finally {
        await execution?.cleanupAsync?.();
      }
    };

    return {
      name,
      cronExpression: defaultCronExpression,
      createTask(configuration: { cronExpression: string } | undefined) {
        const cronExpression = options.preventCustomInterval
          ? defaultCronExpression
          : (configuration?.cronExpression ?? defaultCronExpression);

        const scheduledTask = new Cron(
          cronExpression,
          {
            name,
            timezone: creatorOptions.timezone,
            paused: true,
          },
          () => void catchingCallbackAsync(),
        );
        creatorOptions.logger.logDebug("The scheduled task for cron job was created", {
          name,
          cronExpression: defaultCronExpression,
          timezone: creatorOptions.timezone,
          runOnStart: options.runOnStart,
        });

        return scheduledTask;
      },
      async onStartAsync() {
        if (options.beforeStart) {
          creatorOptions.logger.logDebug("Running beforeStart for job", {
            name,
          });
          await options.beforeStart();
        }

        if (!options.runOnStart) return;

        creatorOptions.logger.logDebug("The cron job is configured to run on start, executing callback", {
          name,
        });
        await catchingCallbackAsync();
      },
      async executeAsync() {
        await catchingCallbackAsync();
      },
      preventManualExecution: options.preventManualExecution ?? false,
      preventCustomInterval: options.preventCustomInterval ?? false,
      hidden: options.hidden ?? false,
      timezone: creatorOptions.timezone,
    };
  };
};

export type JobCallback<TAllowedNames extends string, TName extends TAllowedNames> = ReturnType<
  typeof createCallback<TAllowedNames, TName>
>;

export const createCronJobCreator = <TAllowedNames extends string = string>(
  creatorOptions: CreateCronJobCreatorOptions<TAllowedNames>,
) => {
  return <TName extends TAllowedNames, TExpression extends string>(
    name: TName,
    defaultCronExpression: TExpression,
    options: CreateCronJobOptions = { runOnStart: false },
  ) => {
    creatorOptions.logger.logDebug("Cron job expression for cron job is valid", {
      name,
      cronExpression: defaultCronExpression,
    });

    const returnValue = {
      withCallback: createCallback<TAllowedNames, TName>(name, defaultCronExpression, options, creatorOptions),
    };

    // This is a type guard to check if the cron expression is valid and give the user a type hint
    return returnValue as unknown as ValidateCron<TExpression> extends true
      ? typeof returnValue
      : "Invalid cron expression";
  };
};
