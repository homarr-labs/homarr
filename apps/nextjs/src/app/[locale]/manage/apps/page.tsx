import { Fragment } from "react";
import { notFound, redirect } from "next/navigation";
import { ActionIcon, ActionIconGroup, Anchor, Avatar, Text } from "@mantine/core";
import { IconBox, IconPencil } from "@tabler/icons-react";

import type { RouterOutputs } from "@homarr/api";
import { api } from "@homarr/api/server";
import { auth } from "@homarr/auth/next";
import type { inferSearchParamsFromSchema } from "@homarr/common/types";
import { getI18n } from "@homarr/translation/server";
import { Link, SearchInput, TablePagination, NoResults } from "@homarr/ui";

import { TourTarget } from "~/components/layout/header/tour-target";
import { ManageCollectionItem, ManageCollectionPage } from "~/components/manage/manage-collection";
import { MobileAffixButton } from "~/components/manage/mobile-affix-button";

import { getAppsSectionAccess } from "../_access";
import { AppDeleteButton } from "./_app-delete-button";
import { appsSearchParamsSchema, createAppsSearchQuery } from "./_apps-search-params";

interface AppsPageProps {
  searchParams: Promise<inferSearchParamsFromSchema<typeof appsSearchParamsSchema>>;
}

export default async function AppsPage(props: AppsPageProps) {
  const session = await auth();
  if (!session) redirect("/auth/login");
  const { canManageAll, canCreate, canAccess } = getAppsSectionAccess(session);
  if (!canAccess) notFound();
  const canDelete = session.user.permissions.includes("app-full-all");

  const searchParams = appsSearchParamsSchema.parse(await props.searchParams);
  const { page: currentPage = 1, pageSize = 10, search } = searchParams;
  // Without app-modify-all the user may add apps but not browse the ones they cannot manage,
  // so the list stays empty instead of leaking every app name and URL.
  const { items: apps, totalCount } = canManageAll
    ? await api.app.getPaginated(searchParams)
    : { items: [], totalCount: 0 };
  const totalPages = Math.ceil(totalCount / pageSize);

  if (totalPages > 0 && currentPage > totalPages) {
    redirect(`/manage/apps${createAppsSearchQuery({ ...searchParams, page: totalPages })}`);
  }

  const t = await getI18n("app");
  const tCommon = await getI18n("common");
  const hasSearch = canManageAll && Boolean(search?.trim());
  const editQuery = createAppsSearchQuery(searchParams);

  const emptyState = !canManageAll ? (
    <NoResults
      icon={IconBox}
      title={t("page.list.noResults.createOnlyTitle")}
      description={t("page.list.noResults.createOnlyDescription")}
      action={{ label: t("page.list.noResults.action"), href: "/manage/apps/new" }}
    />
  ) : hasSearch ? (
    <NoResults
      icon={IconBox}
      title={t("page.list.noResults.filteredTitle")}
      description={t("page.list.noResults.filteredDescription", { search: search ?? "" })}
      action={{ label: tCommon("action.clearSearch"), href: "/manage/apps" }}
    />
  ) : (
    <NoResults
      icon={IconBox}
      title={t("page.list.noResults.title")}
      description={t("page.list.noResults.description")}
      action={{ label: t("page.list.noResults.action"), href: "/manage/apps/new", hidden: !canCreate }}
    />
  );

  const page = (
    <ManageCollectionPage
      title={tCommon("entity.apps")}
      ariaLabel={t("page.list.ariaLabel")}
      itemCount={apps.length}
      emptyState={emptyState}
      primaryAction={
        canCreate ? (
          <TourTarget id="manage-apps-create">
            <MobileAffixButton component={Link} href="/manage/apps/new">
              {t("page.create.title")}
            </MobileAffixButton>
          </TourTarget>
        ) : undefined
      }
      toolbar={
        canManageAll ? (
          <SearchInput placeholder={`${t("search")}...`} ariaLabel={t("search")} defaultValue={search} flexExpand />
        ) : undefined
      }
      footer={totalPages > 1 ? <TablePagination total={totalPages} /> : undefined}
      floatingPrimaryAction={canCreate}
    >
      {apps.map((app) => (
        <AppItem
          key={app.id}
          app={app}
          canDelete={canDelete}
          editHref={`/manage/apps/edit/${app.id}${editQuery}`}
          editLabel={tCommon("action.editNamed", { name: app.name })}
        />
      ))}
    </ManageCollectionPage>
  );

  return apps.length > 0 ? <TourTarget id="manage-apps-list">{page}</TourTarget> : page;
}

interface AppItemProps {
  app: RouterOutputs["app"]["getPaginated"]["items"][number];
  canDelete: boolean;
  editHref: string;
  editLabel: string;
}

const AppItem = ({ app, canDelete, editHref, editLabel }: AppItemProps) => {
  const descriptionLines = app.description?.split("\n");

  return (
    <ManageCollectionItem
      leading={<Avatar size={36} src={app.iconUrl} radius="sm" styles={{ image: { objectFit: "contain" } }} alt="" />}
      title={
        <Text component="span" fw={600} lineClamp={1}>
          {app.name}
        </Text>
      }
      description={
        descriptionLines ? (
          <Text size="sm" c="dimmed" lineClamp={2}>
            {descriptionLines.map((line, index) => (
              <Fragment key={index}>
                {line}
                {index < descriptionLines.length - 1 && <br />}
              </Fragment>
            ))}
          </Text>
        ) : undefined
      }
      metadata={
        app.href ? (
          <Anchor
            href={app.href}
            target="_blank"
            rel="noreferrer"
            lineClamp={1}
            size="sm"
            style={{ wordBreak: "break-all" }}
          >
            {app.href}
          </Anchor>
        ) : undefined
      }
      actions={
        <ActionIconGroup>
          <ActionIcon component={Link} href={editHref} variant="subtle" color="gray" size={44} aria-label={editLabel}>
            <IconPencil size={18} stroke={1.5} />
          </ActionIcon>
          {canDelete && <AppDeleteButton app={app} />}
        </ActionIconGroup>
      }
    />
  );
};
