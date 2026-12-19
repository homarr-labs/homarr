import { parse, stringify } from "superjson";

import { createDemoBoardWritePlanAsync } from "./demo-board/seed";

import { createId, objectKeys } from "@homarr/common";
import type { GridAlgorithmItem } from "@homarr/common";
import { BUNDLED_CUSTOM_WIDGETS, customWidgetDefinitionSchema } from "@homarr/custom-widgets/core";
import {
  assistantProviderPresets,
  createDocumentationLink,
  credentialsAdminGroup,
  defaultBookmarkApps,
  everyoneGroup,
  getIntegrationDefaultUrl,
  getIntegrationName,
  integrationDefs,
  integrationKinds,
  normalizeBoardLayoutRoles,
  projectRootSections,
} from "@homarr/definitions";
import type { IntegrationKind } from "@homarr/definitions";
import { defaultServerSettings, defaultServerSettingsKeys } from "@homarr/server-settings";
import { createDeckLayerResolver } from "@homarr/validation/container-deck";
import { boardGridCoordinateLimit } from "@homarr/validation/shared";

import type { Database, InferInsertModel, SQL } from "..";
import { eq, executeWritePlanAsync, inArray } from "..";
import type { BoardWithLayoutPositions } from "../queries";
import { getMaxGroupPositionAsync, placeAllWidgetsAsync, writeBoardPlacementsAsync } from "../queries";
import {
  getServerSettingByKeyAsync,
  insertServerSettingByKeyAsync,
  updateServerSettingByKeyAsync,
} from "../queries/server-setting";

import {
  apps,
  assistantConfigurations,
  boards,
  customWidgetDefinitions,
  groupMembers,
  groupPermissions,
  groups,
  integrations,
  itemLayouts,
  items,
  layouts,
  onboarding,
  searchEngines,
  sections,
  sectionLayouts,
  users,
} from "../schema";
import type { Integration } from "../schema";

const isTruthyEnv = (value: string | undefined) => ["1", "yes", "t", "true"].includes((value ?? "").toLowerCase());

export const seedDataAsync = async (db: Database) => {
  if (isTruthyEnv(process.env.UNSAFE_ENABLE_MOCK_INTEGRATION)) {
    console.warn(
      "UNSAFE_ENABLE_MOCK_INTEGRATION is enabled: mock integration is available in the UI. Disable by setting UNSAFE_ENABLE_MOCK_INTEGRATION=false.",
    );
  }

  await seedEveryoneGroupAsync(db);
  await seedOnboardingAsync(db);
  await seedServerSettingsAsync(db);
  await seedAssistantConfigurationAsync(db);
  await seedDefaultSearchEnginesAsync(db);
  await seedDefaultIntegrationsAsync(db);
  await seedDefaultAppsAsync(db);
  await seedDefaultBoardAsync(db);
  await seedDefaultCustomWidgetsAsync(db);
  await seedBoardWidgetsAsync(db);

  if (isTruthyEnv(process.env.DEMO_MODE)) {
    await seedDemoUserAsync(db);
  }

  await seedProtectedBoardLayoutsAsync(db);
};

const seedAssistantConfigurationAsync = async (db: Database) => {
  const provider = assistantProviderPresets.homarr;
  const workshopBaseUrl = process.env.WORKSHOP_API_URL ?? process.env.HOMARR_WEBSITE_URL;
  let baseUrl: string = provider.baseUrl;
  if (workshopBaseUrl) {
    baseUrl = `${workshopBaseUrl.replace(/\/+$/u, "")}/api/ai/v1`;
  }

  await db
    .insert(assistantConfigurations)
    .values({
      id: "default",
      enabled: true,
      provider: "homarr",
      baseUrl,
      modelDiscoveryPath: provider.modelDiscoveryPath,
      modelId: "homarr/model",
    })
    .onConflictDoNothing();
};

export const seedProtectedBoardLayoutsAsync = async (db: Database, boardId?: string) => {
  const targets = boardId ? [{ id: boardId }] : await db.select({ id: boards.id }).from(boards);
  for (const { id } of targets) {
    await writeBoardPlacementsAsync(db, id, (board) => getProtectedLayoutWrites(db, board));
  }
};

const getProtectedLayoutWrites = (db: Database, board: BoardWithLayoutPositions): SQL[] => {
  const writes: SQL[] = [];
  if (board.layouts.length < 2) {
    const mobile = {
      id: createId(),
      name: "Mobile",
      columnCount: 3,
      breakpoint: 0,
      role: "mobile" as const,
      boardId: board.id,
    };
    const [base] = board.layouts;
    if (!base) {
      return [
        db
          .insert(layouts)
          .values([
            mobile,
            { id: createId(), name: "Base", columnCount: 10, breakpoint: 768, role: "base", boardId: board.id },
          ])
          .getSQL(),
      ];
    }

    writes.push(db.update(layouts).set({ role: "base", breakpoint: 768 }).where(eq(layouts.id, base.id)).getSQL());
    writes.push(db.insert(layouts).values(mobile).getSQL());
    writes.push(...getMissingPositionWrites(db, board, { ...base, role: "base" }, mobile));
    return writes;
  }

  const normalized = normalizeBoardLayoutRoles(board.layouts);
  for (const { id, role, breakpoint } of normalized) {
    const previous = board.layouts.find((layout) => layout.id === id);
    if (previous?.role === role && previous.breakpoint === breakpoint) continue;
    writes.push(db.update(layouts).set({ role, breakpoint }).where(eq(layouts.id, id)).getSQL());
  }
  const mobile = normalized.find((layout) => layout.role === "mobile");
  const base = normalized.find((layout) => layout.role === "base");
  if (mobile && base) writes.push(...getMissingPositionWrites(db, board, base, mobile));
  return writes;
};

const getLayoutElements = (board: BoardWithLayoutPositions, layoutId: string): GridAlgorithmItem[] => [
  ...board.items.flatMap((item) =>
    item.layouts
      .filter((layout) => layout.layoutId === layoutId)
      .map((layout) => ({
        ...layout,
        id: item.id,
        type: "item" as const,
      })),
  ),
  ...board.sections.flatMap((section) => {
    if (section.kind !== "container") return [];
    const layout = section.layouts.find((position) => position.layoutId === layoutId);
    if (!layout?.parentSectionId) return [];
    return [{ ...layout, id: section.id, type: "section" as const, sectionId: layout.parentSectionId }];
  }),
];

const fitProjectedPosition = (element: GridAlgorithmItem, columns: number, occupied: GridAlgorithmItem[]) => {
  const width = Math.min(element.width, columns);
  const { height } = element;
  const fits = (x: number, y: number) =>
    x + width <= columns &&
    y + height <= boardGridCoordinateLimit &&
    !occupied.some(
      (other) =>
        x < other.xOffset + other.width &&
        x + width > other.xOffset &&
        y < other.yOffset + other.height &&
        y + height > other.yOffset,
    );
  if (fits(element.xOffset, element.yOffset)) return { ...element, width };

  const rows = new Set([0, ...occupied.map((other) => other.yOffset + other.height)]);
  for (const yOffset of [...rows].toSorted((a, b) => a - b)) {
    for (let xOffset = 0; xOffset + width <= columns; xOffset++) {
      if (fits(xOffset, yOffset)) return { ...element, width, xOffset, yOffset };
    }
  }
  return null;
};

const getMissingPositionWrites = (
  db: Database,
  board: BoardWithLayoutPositions,
  source: InferInsertModel<typeof layouts>,
  target: InferInsertModel<typeof layouts>,
): SQL[] => {
  const elements = getLayoutElements(board, source.id);
  const retained = getLayoutElements(board, target.id);
  const placedItems = new Set(retained.filter((element) => element.type === "item").map(({ id }) => id));
  const widths = new Map<string, number>();
  for (const section of board.sections) {
    if (section.kind === "empty") {
      widths.set(section.id, target.columnCount);
      continue;
    }
    const layout = section.layouts.find((position) => position.layoutId === target.id);
    if (layout) widths.set(section.id, layout.width);
  }
  const placed = { item: placedItems, section: widths };
  if (elements.every((element) => placed[element.type].has(element.id))) return [];

  const deckSections = board.sections.map(({ id, kind, options }) => {
    if (kind !== "container" || !options) return { id, kind };
    try {
      return { id, kind, options: parse<unknown>(options) };
    } catch {
      return { id, kind };
    }
  });
  const getLayer = createDeckLayerResolver(deckSections, board.items, [...elements, ...retained]);
  const projected = projectRootSections({ sections: board.sections, elements, source, target, getLayer });
  if (!projected) return [];

  const group = (element: GridAlgorithmItem) => JSON.stringify([element.sectionId, getLayer?.(element)]);
  const occupied = Map.groupBy(retained, group);
  const itemPositions: InferInsertModel<typeof itemLayouts>[] = [];
  const sectionPositions: InferInsertModel<typeof sectionLayouts>[] = [];
  for (const element of projected.toReversed()) {
    if (placed[element.type].has(element.id)) continue;
    const columns = widths.get(element.sectionId);
    if (!columns) continue;
    const layer = group(element);
    const occupants = occupied.get(layer) ?? [];
    const position = fitProjectedPosition(element, columns, occupants);
    if (!position) {
      console.warn("No space for missing board placement within grid bounds", {
        boardId: board.id,
        layoutId: target.id,
        sectionId: element.sectionId,
        elementType: element.type,
        elementId: element.id,
      });
      continue;
    }
    occupants.push(position);
    occupied.set(layer, occupants);

    const { id, sectionId, xOffset, yOffset, width, height } = position;
    const geometry = { layoutId: target.id, xOffset, yOffset, width, height };
    if (element.type === "item") {
      placedItems.add(id);
      itemPositions.push({ ...geometry, itemId: id, sectionId });
    } else {
      widths.set(id, width);
      sectionPositions.push({ ...geometry, sectionId: id, parentSectionId: sectionId });
    }
  }
  const writes: SQL[] = [];
  if (itemPositions.length > 0) writes.push(db.insert(itemLayouts).values(itemPositions).getSQL());
  if (sectionPositions.length > 0) writes.push(db.insert(sectionLayouts).values(sectionPositions).getSQL());
  return writes;
};

const seedEveryoneGroupAsync = async (db: Database) => {
  const group = await db.query.groups.findFirst({
    where: eq(groups.name, everyoneGroup),
  });

  if (group) {
    console.log("Skipping seeding of group 'everyone' as it already exists");
    return;
  }

  await db.insert(groups).values({
    id: createId(),
    name: everyoneGroup,
    position: -1,
  });
  console.log("Created group 'everyone' through seed");
};

const seedOnboardingAsync = async (db: Database) => {
  const existing = await db.query.onboarding.findFirst();

  if (existing) {
    console.log("Skipping seeding of onboarding as it already exists");
    return;
  }

  await db.insert(onboarding).values({
    id: createId(),
    step: "start",
  });
  console.log("Created onboarding step through seed");
};

const seedDefaultSearchEnginesAsync = async (db: Database) => {
  const existingSearchEngines = await db.$count(searchEngines);

  if (existingSearchEngines > 0) {
    console.log("Skipping seeding of default search engines as some already exists");
    return;
  }

  const homarrId = createId();
  const defaultSearchEngines = [
    {
      id: createId(),
      name: "Google",
      iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/google.svg",
      short: "g",
      description: "Search the web with Google",
      urlTemplate: "https://www.google.com/search?q=%s",
      type: "generic" as const,
      integrationId: null,
    },
    {
      id: createId(),
      name: "YouTube",
      iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/youtube.svg",
      short: "yt",
      description: "Search for videos on YouTube",
      urlTemplate: "https://www.youtube.com/results?search_query=%s",
      type: "generic" as const,
      integrationId: null,
    },
    {
      id: homarrId,
      name: "Homarr Docs",
      iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/homarr.svg",
      short: "docs",
      description: "Search the Homarr documentation",
      urlTemplate: `${createDocumentationLink("/search")}?q=%s`,
      type: "generic" as const,
      integrationId: null,
    },
  ];

  await db.insert(searchEngines).values(defaultSearchEngines);
  console.log(`Created ${defaultSearchEngines.length} default search engines through seeding process`);

  // Set Homarr docs as the default search engine in server settings
  const searchSettings = await getServerSettingByKeyAsync(db, "search");

  await updateServerSettingByKeyAsync(db, "search", {
    ...searchSettings,
    defaultSearchEngineId: homarrId,
  });
  console.log("Set Homarr docs as the default search engine");
};

const seedServerSettingsAsync = async (db: Database) => {
  const serverSettingsData = await db.query.serverSettings.findMany();

  for (const settingsKey of defaultServerSettingsKeys) {
    const currentDbEntry = serverSettingsData.find((setting) => setting.settingKey === settingsKey);
    if (!currentDbEntry) {
      await insertServerSettingByKeyAsync(db, settingsKey, defaultServerSettings[settingsKey]);
      console.log(`Created serverSetting through seed key=${settingsKey}`);
      continue;
    }

    const currentSettings = await getServerSettingByKeyAsync(db, settingsKey);
    const defaultSettings = defaultServerSettings[settingsKey];
    const missingKeys = objectKeys(defaultSettings).filter((key) => !(key in currentSettings));

    if (missingKeys.length === 0) {
      console.info(`Skipping seeding for serverSetting as it already exists key=${settingsKey}`);
      continue;
    }

    await updateServerSettingByKeyAsync(db, settingsKey, { ...defaultSettings, ...currentSettings });
    console.log(`Updated serverSetting through seed key=${settingsKey}`);
  }
};

const seedDefaultIntegrationsAsync = async (db: Database) => {
  const defaultIntegrations = integrationKinds.reduce<Integration[]>((acc, kind) => {
    const name = getIntegrationName(kind);
    const defaultUrl = getIntegrationDefaultUrl(kind);
    const hasNoAuthOption = integrationDefs[kind].secretKinds.some((kinds) => kinds.length === 0);

    if (defaultUrl !== undefined && hasNoAuthOption) {
      acc.push({
        id: "new",
        name: `${name} Default`,
        url: defaultUrl,
        externalUrl: null,
        kind,
        appId: null,
      });
    }

    return acc;
  }, []);

  if (defaultIntegrations.length === 0) {
    console.warn("No default integrations found to seed");
    return;
  }

  let createdCount = 0;
  await Promise.all(
    defaultIntegrations.map(async (integration) => {
      const existingKind = await db.$count(integrations, eq(integrations.kind, integration.kind));

      if (existingKind > 0) {
        console.log(`Skipping seeding of default ${integration.kind} integration as one already exists`);
        return;
      }

      const newIntegration = {
        ...integration,
        id: createId(),
      };

      await db.insert(integrations).values(newIntegration);
      createdCount++;
    }),
  );

  if (createdCount === 0) {
    console.log("No default integrations were created as they already exist");
    return;
  }

  console.log(`Created ${createdCount} default integrations through seeding process`);
};

const seedDefaultAppsAsync = async (db: Database) => {
  const existingApps = await db.$count(apps);
  if (existingApps > 0) {
    console.log("Skipping seeding of default apps as some already exist");
    return;
  }

  for (const app of defaultBookmarkApps) {
    await db.insert(apps).values({
      id: createId(),
      name: app.name,
      iconUrl: app.iconUrl,
      href: app.href,
    });
  }
  console.log(`Created ${defaultBookmarkApps.length} default apps through seeding process`);
};

const seedDefaultBoardAsync = async (db: Database) => {
  const existingBoard = await db.query.boards.findFirst();

  if (existingBoard) {
    console.log("Skipping seeding of default board as one already exists");
    return;
  }

  const boardId = createId();
  await db.insert(boards).values({
    id: boardId,
    name: "dashboard",
    isPublic: false,
  });
  await db.insert(sections).values({
    id: createId(),
    kind: "empty",
    xOffset: 0,
    yOffset: 0,
    boardId,
  });
  await db.insert(layouts).values([
    {
      id: createId(),
      name: "Mobile",
      columnCount: 3,
      breakpoint: 0,
      role: "mobile",
      boardId,
    },
    {
      id: createId(),
      name: "Base",
      columnCount: 10,
      breakpoint: 768,
      role: "base",
      boardId,
    },
  ]);

  const everyoneGroupRow = await db.query.groups.findFirst({
    where: eq(groups.name, everyoneGroup),
  });
  if (everyoneGroupRow) {
    await db.update(groups).set({ homeBoardId: boardId }).where(eq(groups.id, everyoneGroupRow.id));
    console.log("Set default board as home board for everyone group");
  }

  console.log("Created default board 'dashboard' through seed");
};

const demoStatsIntegrationKinds = [
  "sonarr",
  "radarr",
  "qBittorrent",
  "proxmox",
  "piHole",
  "immich",
  "karakeep",
  "mealie",
  "spoolman",
] as const satisfies readonly IntegrationKind[];

const demoApps = [
  {
    name: "Sonarr",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/sonarr.svg",
    href: "https://sonarr.tv",
  },
  {
    name: "Radarr",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/radarr.svg",
    href: "https://radarr.video",
  },
  {
    name: "Plex",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
    href: "https://plex.tv",
  },
  {
    name: "Jellyfin",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/jellyfin.svg",
    href: "https://jellyfin.org",
  },
  {
    name: "Proxmox",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/proxmox.svg",
    href: "https://proxmox.com",
  },
  {
    name: "Pi-hole",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/pi-hole.svg",
    href: "https://pi-hole.net",
  },
  {
    name: "Grafana",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/grafana.svg",
    href: "https://grafana.com",
  },
  {
    name: "Portainer",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/portainer.svg",
    href: "https://portainer.io",
  },
  {
    name: "Uptime Kuma",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/uptime-kuma.svg",
    href: "https://uptime.kuma.pet",
  },
  {
    name: "Nextcloud",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/nextcloud.svg",
    href: "https://nextcloud.com",
  },
  {
    name: "qBittorrent",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/qbittorrent.svg",
    href: "https://qbittorrent.org",
  },
  {
    name: "Overseerr",
    iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/overseerr.svg",
    href: "https://overseerr.dev",
  },
] as const;

const seedDemoUserAsync = async (db: Database) => {
  const existingUser = await db.query.users.findFirst({
    where: eq(users.name, "demo"),
  });

  if (existingUser) {
    console.log("Skipping seeding of demo user as it already exists");
    return;
  }

  const userId = createId();
  const plan: SQL[] = [];

  plan.push(
    db
      .insert(users)
      .values({
        id: userId,
        name: "demo",
        email: "demo@example.com",
        password: "$2b$10$odRXt5e95kSQV5Axmk/FeO6GVOxuRQQ8NnRcBA78Wg4V3kZxPY68u",
      })
      .getSQL(),
  );

  const maxPosition = await getMaxGroupPositionAsync(db);
  const groupId = createId();
  plan.push(
    db
      .insert(groups)
      .values({
        id: groupId,
        name: credentialsAdminGroup,
        ownerId: userId,
        position: maxPosition + 1,
      })
      .getSQL(),
  );
  plan.push(
    db
      .insert(groupPermissions)
      .values({
        groupId,
        permission: "admin",
      })
      .getSQL(),
  );
  plan.push(
    db
      .insert(groupMembers)
      .values({
        groupId,
        userId,
      })
      .getSQL(),
  );

  plan.push(
    db
      .update(onboarding)
      .set({
        step: "finish",
        previousStep: "setup",
      })
      .getSQL(),
  );

  const integrationId = createId();
  plan.push(
    db
      .insert(integrations)
      .values({
        id: integrationId,
        name: "Demo Integration",
        url: "https://demo.homarr.dev",
        kind: "mock",
        appId: null,
      })
      .getSQL(),
  );

  const statsIntegrationRows = demoStatsIntegrationKinds.map((kind) => ({
    id: createId(),
    name: getIntegrationName(kind),
    url: "https://demo.homarr.dev",
    kind,
    appId: null,
  }));
  plan.push(db.insert(integrations).values(statsIntegrationRows).getSQL());
  const appRows = demoApps.map((app) => ({ id: createId(), ...app }));
  plan.push(db.insert(apps).values(appRows).getSQL());
  plan.push(
    ...(await createDemoBoardWritePlanAsync(db, {
      userId,
      mockIntegrationId: integrationId,
      apps: appRows,
      statsIntegrations: statsIntegrationRows,
    })),
  );
  await executeWritePlanAsync(db, plan);

  console.log("Demo mode enabled: created demo user and showcase board. Disable by setting DEMO_MODE=false.");
};

const seedDefaultCustomWidgetsAsync = async (db: Database) => {
  const seedIds = BUNDLED_CUSTOM_WIDGETS.map(({ id }) => id);
  const existing = await db.query.customWidgetDefinitions.findMany({
    columns: { id: true },
    where: inArray(customWidgetDefinitions.id, seedIds),
  });
  const existingIds = new Set(existing.map(({ id }) => id));
  const values = BUNDLED_CUSTOM_WIDGETS.filter(({ id }) => !existingIds.has(id)).map(({ id, widget }) => {
    const definition = customWidgetDefinitionSchema.parse(widget);
    return {
      id,
      name: definition.name,
      description: definition.description ?? null,
      iconUrl: definition.iconUrl ?? null,
      sources: stringify(definition.sources),
      requests: stringify(definition.requests),
      options: stringify(definition.options),
      template: definition.template,
      enabled: false,
      creatorId: null,
    };
  });
  if (values.length === 0) {
    console.log("Skipping seeding of bundled custom widgets because they already exist");
    return;
  }
  await db.insert(customWidgetDefinitions).values(values);
  console.log(`Created ${values.length} bundled custom widgets through seeding process`);
};

const seedBoardWidgetsAsync = async (db: Database) => {
  const existingItems = await db.$count(items);
  if (existingItems > 0) {
    console.log("Skipping seeding of board widgets as some already exist");
    return;
  }

  const board = await db.query.boards.findFirst({
    with: { sections: true, layouts: true },
  });
  if (!board) return;

  const section = board.sections.find((sec) => sec.kind === "empty");
  const layout = board.layouts.find((candidate) => candidate.role === "base") ?? board.layouts[0];
  if (!section || !layout) return;

  const allIntegrations = await db.query.integrations.findMany();
  const allApps = await db.query.apps.findMany();

  const count = await placeAllWidgetsAsync(
    db,
    { boardId: board.id, sectionId: section.id, layoutId: layout.id, columnCount: layout.columnCount },
    allIntegrations,
    allApps,
  );

  console.log(`Placed ${count} widgets on board`);
};
