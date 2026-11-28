"use client";

import { useCallback, useMemo } from "react";
import { clientApi } from "@homarr/api/client";
import { useModalAction } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";

import type { WidgetComponentProps } from "../definition";
import { WidgetQueryLoadingState } from "../common/query-state-indicator";
import { getUsableWidgetQueryData } from "../common/query-state";
import { IntegrationErrorIndicator } from "../common/integration-error-indicator";
import { BeszelSystemStatsModal } from "../beszel/_shared/system-stats-modal";
import { beszelSystemTableRow, healthSystemTableRow } from "./model";
import type { SystemTableRow } from "./model";
import { SystemInfoTable } from "./table";

export default function BeszelSystemTableWidget(props: WidgetComponentProps<"beszelSystemTable">) {
  const { openModal } = useModalAction(BeszelSystemStatsModal);
  const tHealth = useI18n("widget.healthMonitoring.rework");
  const query = clientApi.widget.beszel.getSystemTable.useQuery({ integrationIds: props.integrationIds });
  const results = getUsableWidgetQueryData(query);
  const rows = useMemo(
    () =>
      (results ?? []).flatMap((result) => {
        if (result.systems)
          return result.systems.map((system) =>
            beszelSystemTableRow(result.integrationId, result.integrationName, system),
          );
        return [
          {
            ...healthSystemTableRow(
              result.integrationId,
              result.integrationName,
              result.healthInfo,
              undefined,
              undefined,
              result.integrationKind,
            ),
            statusLabel: result.healthInfo ? tHealth("memoryAvailable") : tHealth("unavailable"),
          },
        ];
      }),
    [results, tHealth],
  );
  const onRowClick = useCallback(
    (row: SystemTableRow) => {
      if (row.beszel) openModal({ integrationId: row.integrationId, systemId: row.id }, { title: row.name });
    },
    [openModal],
  );
  if (query.isPending && !results) return <WidgetQueryLoadingState />;
  return (
    <div style={{ position: "relative", height: "100%" }}>
      <div style={{ position: "absolute", top: 4, right: 8, zIndex: 1 }}>
        <IntegrationErrorIndicator results={results ?? []} />
      </div>
      <SystemInfoTable {...props} rows={rows} onRowClick={onRowClick} isRowInteractive={(row) => row.beszel !== null} />
    </div>
  );
}
