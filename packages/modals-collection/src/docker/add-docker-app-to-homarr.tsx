import { Avatar, Button, Group, List, LoadingOverlay, Select, Stack, Text, TextInput } from "@mantine/core";
import { z } from "zod/v4";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { buildDockerServiceUrlCandidates } from "@homarr/definitions";
import { useZodForm } from "@homarr/form";
import { createModal } from "@homarr/modals";
import { showErrorNotification, showSuccessNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { appHrefSchema, formatLinkedDockerContainer } from "@homarr/validation/app";

interface AddDockerAppToHomarrProps {
  selectedContainers: RouterOutputs["docker"]["getContainers"]["containers"];
  initialUrls?: (string | null)[];
}

const formSchema = z.object({
  boardId: z.string().nullable(),
  containerUrls: z.array(appHrefSchema),
});

export const AddDockerAppToHomarrModal = createModal<AddDockerAppToHomarrProps>(({ actions, innerProps }) => {
  const t = useI18n();
  const utils = clientApi.useUtils();
  const boards = clientApi.board.catalog.useQuery();
  const destinations =
    boards.data
      ?.filter((board) => board.permissions.hasChangeAccess)
      .map((board) => ({ value: board.id, label: board.name })) ?? [];
  const form = useZodForm(formSchema, {
    initialValues: {
      boardId: null,
      containerUrls: innerProps.selectedContainers.map((container, index) => {
        const initialUrl = innerProps.initialUrls?.[index];
        if (initialUrl !== undefined) return initialUrl;

        const candidates = buildDockerServiceUrlCandidates({
          containerName: container.name,
          endpointHost: container.host,
          ports: container.ports,
        }).filter(({ url }) => url.length > 0);

        return candidates.find(({ scopes }) => scopes.includes("browser"))?.url ?? candidates[0]?.url ?? null;
      }),
    },
  });
  const notifications = {
    onSuccess() {
      void utils.app.invalidate();
      actions.closeModal();
      showSuccessNotification({
        title: t("docker.action.addToHomarr.notification.success.title"),
        message: t("docker.action.addToHomarr.notification.success.message"),
      });
    },
    onError() {
      showErrorNotification({
        title: t("docker.action.addToHomarr.notification.error.title"),
        message: t("docker.action.addToHomarr.notification.error.message"),
      });
    },
  };
  const createApps = clientApi.app.createMany.useMutation(notifications);
  const importApps = clientApi.board.importDockerApps.useMutation({
    onSuccess() {
      void utils.board.invalidate();
      notifications.onSuccess();
    },
    onError(error) {
      if (error.data?.code === "NOT_FOUND") {
        form.setFieldError("boardId", t("docker.action.addToHomarr.modal.unavailable"));
        void boards.refetch();
        return;
      }
      notifications.onError();
    },
  });
  const isPending = createApps.isPending || importApps.isPending;
  const handleSubmit = ({ containerUrls, boardId }: z.infer<typeof formSchema>) => {
    if (isPending) return;
    const apps = innerProps.selectedContainers.map((container, index) => ({
      name: container.name,
      iconUrl: container.iconUrl,
      description: null,
      href: containerUrls[index] || null,
      pingUrl: null,
      dockerContainer: formatLinkedDockerContainer(container),
    }));
    if (boardId) {
      importApps.mutate({ boardId, apps });
    } else {
      createApps.mutate(apps);
    }
  };
  return (
    <form onSubmit={form.onSubmit(handleSubmit)}>
      <LoadingOverlay visible={isPending} />
      <Stack>
        <List spacing={"xs"}>
          {innerProps.selectedContainers.map((container, index) => {
            const inputProps = form.getInputProps(`containerUrls.${index}`);
            return (
              <List.Item
                styles={{ itemWrapper: { width: "100%" }, itemLabel: { flex: 1 } }}
                icon={
                  <Avatar
                    variant="outline"
                    radius={container.iconUrl ? "sm" : "md"}
                    size={30}
                    styles={{ image: { objectFit: "contain" } }}
                    src={container.iconUrl}
                  >
                    {container.name.at(0)?.toUpperCase()}
                  </Avatar>
                }
                key={container.id}
              >
                <Group justify="space-between" wrap={"nowrap"}>
                  <Text lineClamp={1}>{container.name}</Text>
                  <TextInput {...inputProps} value={inputProps.value ?? ""} />
                </Group>
              </List.Item>
            );
          })}
        </List>
        <Select
          {...form.getInputProps("boardId")}
          label={t("docker.action.addToHomarr.modal.destination")}
          placeholder={t("docker.action.addToHomarr.modal.appsOnly")}
          data={destinations}
          disabled={boards.isLoading || isPending}
          searchable
          clearable
          clearButtonProps={{ "aria-label": t("docker.action.addToHomarr.modal.clear") }}
          nothingFoundMessage={t("common.noResults")}
        />
        <Group justify="end">
          <Button onClick={actions.closeModal} variant="light" px={"xl"}>
            {t("common.action.cancel")}
          </Button>
          <Button type="submit" px={"xl"} disabled={isPending}>
            {t("common.action.add")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}).withOptions({
  defaultTitle(t) {
    return t("docker.action.addToHomarr.modal.title");
  },
  size: "lg",
});
