import { notFound } from "next/navigation";
import { Container, Stack, Title } from "@mantine/core";
import { TRPCError } from "@trpc/server";

import { getBoardByNameAsync } from "@homarr/api/board-server";
import { api } from "@homarr/api/server";
import { capitalize } from "@homarr/common";
import { db } from "@homarr/db";
import { getServerSettingByKeyAsync } from "@homarr/db/queries";
import { getI18n } from "@homarr/translation/server";

import { getBoardPermissionsAsync } from "~/components/board/permissions/server";
import { BoardSettingsForm } from "./_settings-form";

interface Props {
  params: Promise<{
    name: string;
  }>;
}

const getBoardSettingsAsync = async (name: string) => {
  try {
    const board = await getBoardByNameAsync(name);
    const { hasChangeAccess, hasFullAccess } = await getBoardPermissionsAsync(board);
    if (!hasChangeAccess) {
      notFound();
    }

    if (!hasFullAccess) {
      return {
        board,
        hasFullAccess,
        permissions: { users: [], groups: [], inherited: [] },
        isInstanceHomeBoard: false,
      };
    }

    const [permissions, boardSettings] = await Promise.all([
      api.board.getBoardPermissions({ id: board.id }),
      getServerSettingByKeyAsync(db, "board"),
    ]);

    return {
      board,
      hasFullAccess,
      permissions,
      isInstanceHomeBoard: boardSettings.homeBoardId === board.id || boardSettings.mobileHomeBoardId === board.id,
    };
  } catch (error) {
    // Ignore not found errors and redirect to 404
    // error is already logged in _layout-creator.tsx
    if (error instanceof TRPCError && (error.code === "NOT_FOUND" || error.code === "BAD_REQUEST")) {
      notFound();
    }

    throw error;
  }
};

export default async function BoardSettingsPage(props: Props) {
  const { name } = await props.params;
  const { board, permissions, hasFullAccess, isInstanceHomeBoard } = await getBoardSettingsAsync(name);
  const t = await getI18n("board.setting");

  return (
    <Container size="xl" px={{ base: "md", md: "xl" }}>
      <Stack>
        <Title>{t("title", { boardName: capitalize(board.name) })}</Title>
        <BoardSettingsForm
          board={board}
          permissions={permissions}
          hasFullAccess={hasFullAccess}
          isInstanceHomeBoard={isInstanceHomeBoard}
        />
      </Stack>
    </Container>
  );
}
