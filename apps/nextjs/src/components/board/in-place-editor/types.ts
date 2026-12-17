import type { ItemDestination } from "@homarr/boards/deck";
import type { WidgetKind } from "@homarr/definitions";
import type { WidgetEditModalState } from "@homarr/widgets/modals";

export interface AreaRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AddInPlaceStep = "idle" | "pick" | "configure" | "createApp" | "workshop";

export type PickTarget =
  | { type: "widget"; kind: WidgetKind }
  | { type: "custom"; id: string; name: string; defaultOptions: unknown; configurationVersion: number }
  | { type: "app"; appId: string; name: string }
  | { type: "existing"; kind: WidgetKind; value: WidgetEditModalState; appId?: string };

export interface AreaSize {
  width: number;
  height: number;
}

type CommitHandler = (value: WidgetEditModalState, baseline?: WidgetEditModalState, area?: AreaRect) => void;

export interface EditInPlaceInput extends ItemDestination {
  area: AreaRect;
  itemId: string;
  kind: WidgetKind;
  value: WidgetEditModalState;
  appId?: string;
  onCommit: CommitHandler;
}

export interface AddInPlaceSession extends ItemDestination {
  mode: "create" | "edit";
  area: AreaRect;
  baseArea: AreaRect;
  highlighted?: PickTarget;
  picked?: PickTarget;
  draft?: WidgetEditModalState;
  baseline?: WidgetEditModalState;
  baselineArea?: AreaRect;
  dirty: boolean;
  editItemId?: string;
  createAppName?: string;
  createAppAttempt?: symbol;
  workshopSelection?: { submissionId: string; attempt: symbol };
  onCommit?: CommitHandler;
}

export interface AddInPlaceState {
  step: AddInPlaceStep;
  session: AddInPlaceSession | null;
}
