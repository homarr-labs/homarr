import { createId, splitToChunksWithNItems, Stopwatch } from "@homarr/common";
import { env } from "@homarr/common/env";
import { createLogger } from "@homarr/core/infrastructure/logs";
import { ErrorWithMetadata } from "@homarr/core/infrastructure/logs/error";
import { publishLockOwnedStatusAsync } from "@homarr/cron-job-status/publisher";
import { EVERY_WEEK } from "@homarr/cron-jobs-core/expressions";
import type { InferInsertModel, SQL } from "@homarr/db";
import { and, count, db, eq, executeWritePlanAsync, inArray } from "@homarr/db";
import { iconRepositories, icons, serverSettings } from "@homarr/db/schema";
import type { IconCatalogValidator } from "@homarr/icons";
import { fetchIconsAsync, getIconCatalogStateAsync, iconCatalogSettingKey } from "@homarr/icons";
import { createLockChannel } from "@homarr/redis";

import { createCronJob } from "../lib";

const logger = createLogger({ module: "iconsUpdaterJobs" });
const jobName = "iconsUpdater";
const lock = createLockChannel("icons-updater:lock", { useBoundedCacheClient: true });
const lockTtlSeconds = 120;
const lockRenewalIntervalMs = 30_000;

export const iconsUpdaterJob = createCronJob(jobName, EVERY_WEEK, {
  runOnStart: true,
  expectedMaximumDurationInMillis: 10 * 1000,
}).withCallback({ prepareAsync: prepareIconRefreshAsync });

async function prepareIconRefreshAsync() {
  if (env.NO_EXTERNAL_CONNECTION) return null;

  const token = await lock.acquireAsync(lockTtlSeconds).catch((cause: unknown) => {
    logger.warn(new ErrorWithMetadata("Unable to acquire the icon updater lock", {}, { cause }));
    return undefined;
  });
  if (token === null) return null;

  if (token === undefined) {
    return { runAsync: () => refreshIconsAsync(async () => true) };
  }

  let lockLost = false;
  const renewLockAsync = async () => {
    if (lockLost) return false;
    try {
      if (!(await lock.renewAsync(token, lockTtlSeconds))) lockLost = true;
    } catch (cause) {
      logger.warn(new ErrorWithMetadata("Unable to renew the icon updater lock", {}, { cause }));
    }
    return !lockLost;
  };
  const renewal = setInterval(() => void renewLockAsync(), lockRenewalIntervalMs);
  renewal.unref();
  const publishStatusAsync = async (status: "running" | "success" | "error") => {
    await publishLockOwnedStatusAsync(jobName, lock, token, status).catch((cause: unknown) => {
      logger.warn(new ErrorWithMetadata("Unable to publish the icon updater status", { status }, { cause }));
    });
  };
  return {
    runAsync: () => refreshIconsAsync(renewLockAsync),
    status: {
      onStartAsync: () => publishStatusAsync("running"),
      onSuccessAsync: () => publishStatusAsync("success"),
      onErrorAsync: () => publishStatusAsync("error"),
    },
    cleanupAsync: async () => {
      clearInterval(renewal);
      await lock.releaseAsync(token).catch((cause: unknown) => {
        logger.warn(new ErrorWithMetadata("Unable to release the icon updater lock", {}, { cause }));
      });
    },
  };
}

async function refreshIconsAsync(canWriteAsync: () => Promise<boolean>) {
  logger.info("Updating icon repository cache...");
  const stopWatch = new Stopwatch();
  const [catalog, repositories] = await Promise.all([
    getIconCatalogStateAsync(db),
    db.query.iconRepositories.findMany(),
  ]);
  const validatorCandidates = new Map<string, IconCatalogValidator>();
  for (const { id, slug } of repositories) {
    const validator = catalog?.state.etags[slug];
    if (validator && typeof validator !== "string" && validator.repositoryId === id) {
      validatorCandidates.set(slug, validator);
    }
  }
  const candidateIds = [...validatorCandidates.values()].map(({ repositoryId }) => repositoryId);
  const counts = await db
    .select({ repositoryId: icons.iconRepositoryId, iconCount: count() })
    .from(icons)
    .where(inArray(icons.iconRepositoryId, candidateIds))
    .groupBy(icons.iconRepositoryId);
  const countsById = new Map(counts.map(({ repositoryId, iconCount }) => [repositoryId, iconCount]));
  const validValidators = [...validatorCandidates].filter(
    ([, { repositoryId, iconCount }]) => (countsById.get(repositoryId) ?? 0) === iconCount,
  );
  const etags = Object.fromEntries(validValidators.map(([slug, validator]) => [slug, validator.etag]));

  const groups = await fetchIconsAsync(etags);
  const refreshed = groups.filter((group) => group.status === "updated");
  logger.info("Fetched icons from repositories", {
    repositoryCount: groups.length,
    iconCount: refreshed.reduce((total, group) => total + group.icons.length, 0),
    unchanged: groups.filter((group) => group.status === "unchanged").length,
    duration: stopWatch.getElapsedInFormattedMilliseconds(),
  });

  stopWatch.reset();
  const activeSlugs = new Set(groups.map((group) => group.slug));
  const refreshedSlugs = new Set(refreshed.map((group) => group.slug));
  const removedRepositories = repositories.filter((repository) => !activeSlugs.has(repository.slug));
  const refreshedIds = repositories.filter((repository) => refreshedSlugs.has(repository.slug)).map(({ id }) => id);
  const currentIcons = await db.query.icons.findMany({
    columns: { id: true, name: true, url: true, checksum: true, iconRepositoryId: true },
    where: inArray(icons.iconRepositoryId, refreshedIds),
  });
  const iconsByRepository = Map.groupBy(currentIcons, (icon) => icon.iconRepositoryId);
  const newRepositories: InferInsertModel<typeof iconRepositories>[] = [];
  const newIcons: InferInsertModel<typeof icons>[] = [];
  const removedIconIds: string[] = [];
  const nextValidators = new Map(validValidators.filter(([slug]) => activeSlugs.has(slug)));

  for (const group of refreshed) {
    const matchingRepository = repositories.find((repository) => repository.slug === group.slug);
    const iconRepositoryId = matchingRepository?.id ?? createId();
    if (!matchingRepository) newRepositories.push({ id: iconRepositoryId, slug: group.slug });

    const persisted = iconsByRepository.get(iconRepositoryId) ?? [];
    const incoming = group.icons.map((icon) => ({
      name: icon.fileNameWithExtension,
      url: icon.imageUrl,
      checksum: icon.checksum,
    }));
    const incomingKeys = new Set(incoming.map(getIconKey));
    const persistedKeys = new Set(persisted.map(getIconKey));
    const removed = persisted.filter((icon) => !incomingKeys.has(getIconKey(icon)));
    const added = incoming.filter((icon) => !persistedKeys.has(getIconKey(icon)));

    for (const icon of removed) removedIconIds.push(icon.id);
    for (const icon of added) {
      newIcons.push({
        ...icon,
        id: createId(),
        iconRepositoryId,
      });
    }
    if (group.etag === undefined) nextValidators.delete(group.slug);
    else {
      nextValidators.set(group.slug, {
        etag: group.etag,
        repositoryId: iconRepositoryId,
        iconCount: persisted.length - removed.length + added.length,
      });
    }
  }

  const plan: SQL[] = [];
  if (removedRepositories.length > 0) {
    plan.push(
      db
        .delete(iconRepositories)
        .where(
          inArray(
            iconRepositories.id,
            removedRepositories.map(({ id }) => id),
          ),
        )
        .getSQL(),
    );
  }
  if (newRepositories.length > 0) plan.push(db.insert(iconRepositories).values(newRepositories).getSQL());
  // Keep both deletes and inserts below the SQLite parameter limit as catalogs grow.
  for (const ids of splitToChunksWithNItems(removedIconIds, 5000)) {
    plan.push(db.delete(icons).where(inArray(icons.id, ids)).getSQL());
  }
  for (const chunk of splitToChunksWithNItems(newIcons, 5000)) {
    plan.push(db.insert(icons).values(chunk).getSQL());
  }

  let revision = catalog?.state.revision;
  if (plan.length > 0 || revision === undefined) revision = createId();
  const value = JSON.stringify({
    revision,
    etags: Object.fromEntries([...nextValidators].toSorted(([left], [right]) => left.localeCompare(right))),
  });
  if (value !== catalog?.value) {
    if (!(await canWriteAsync())) {
      logger.info("Skipped icon catalog write because the Redis lock was lost");
      return;
    }

    const guard = catalog
      ? db
          .update(serverSettings)
          .set({ value })
          .where(and(eq(serverSettings.settingKey, iconCatalogSettingKey), eq(serverSettings.value, catalog.value)))
      : db.insert(serverSettings).values({ settingKey: iconCatalogSettingKey, value }).onConflictDoNothing();
    const applied = await executeWritePlanAsync(db, plan, guard.returning().getSQL());
    if (!applied) {
      logger.info("Skipped icon catalog write because the database catalog changed");
      return;
    }
  }

  logger.info("Updated icons in database", {
    duration: stopWatch.getElapsedInFormattedMilliseconds(),
    added: newIcons.length,
    deleted: removedIconIds.length,
  });
}

function getIconKey({ name, url, checksum }: Pick<InferInsertModel<typeof icons>, "name" | "url" | "checksum">) {
  return JSON.stringify([name, url, checksum]);
}
