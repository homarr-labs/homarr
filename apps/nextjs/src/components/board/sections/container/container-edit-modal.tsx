"use client";

import { useEffect, useState } from "react";
import {
  CloseButton,
  ColorInput,
  Fieldset,
  NumberInput,
  Select,
  SegmentedControl,
  Stack,
  Switch,
  TextInput,
  useMantineTheme,
} from "@mantine/core";
import type { z } from "zod/v4";

import type { WidgetKind } from "@homarr/definitions";
import { getWidgetName } from "@homarr/definitions";
import type { UseFormReturnType } from "@homarr/form";
import { useZodForm } from "@homarr/form";
import { createModal, ModalFormFooter, modalSizeForm } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";
import { TextMultiSelect } from "@homarr/ui";
import { deckFirstCards, deckIndicators, deckTransitions } from "@homarr/validation/container-deck";
import { containerSectionOptionsSchema } from "@homarr/validation/shared";
import { loadAllWidgetDefinitions } from "@homarr/widgets/manifest";

import { useSectionItems } from "../use-section-items";

const containerEditFormSchema = containerSectionOptionsSchema.unwrap().superRefine((options, context) => {
  if (!options.autoExpand.enabled || options.autoExpand.itemId !== null) return;
  context.addIssue({ code: "invalid_type", expected: "string", input: null, path: ["autoExpand", "itemId"] });
});

const deckEditFormSchema = containerSectionOptionsSchema.unwrap().pick({ smart: true });

interface ModalProps {
  sectionId: string;
  value: z.infer<typeof containerSectionOptionsSchema>;
  onSuccessfulEdit: (value: z.infer<typeof containerSectionOptionsSchema>) => void;
}

interface DeckFieldsProps {
  form: UseFormReturnType<z.infer<typeof deckEditFormSchema>>;
  initialFocus?: boolean;
}

const DeckFields = ({ form, initialFocus }: DeckFieldsProps) => {
  const tDeck = useI18n("section.container.deck");

  return (
    <Stack gap="sm">
      <Switch
        data-autofocus={initialFocus}
        label={tDeck("option.rotate.label")}
        description={tDeck("option.rotate.description")}
        {...form.getInputProps("smart.rotate", { type: "checkbox" })}
        onChange={(event) => {
          const rotate = event.currentTarget.checked;
          form.setFieldValue("smart.rotate", rotate);
          if (rotate) return;
          for (const field of ["smart.intervalSeconds", "smart.resumeAfterSeconds"] as const) {
            if (!form.errors[field]) continue;
            form.resetField(field);
            form.clearFieldError(field);
          }
        }}
      />
      {form.values.smart?.rotate && (
        <>
          <NumberInput
            label={tDeck("option.intervalSeconds.label")}
            min={3}
            max={3600}
            allowDecimal={false}
            {...form.getInputProps("smart.intervalSeconds")}
          />
          <Switch
            label={tDeck("option.pauseOnHover.label")}
            {...form.getInputProps("smart.pauseOnHover", { type: "checkbox" })}
          />
          <NumberInput
            label={tDeck("option.resumeAfterSeconds.label")}
            description={tDeck("option.resumeAfterSeconds.description")}
            min={0}
            max={3600}
            allowDecimal={false}
            {...form.getInputProps("smart.resumeAfterSeconds")}
          />
        </>
      )}
      <Select
        label={tDeck("option.firstCard.label")}
        allowDeselect={false}
        data={deckFirstCards.map((value) => ({ value, label: tDeck(`option.firstCard.option.${value}`) }))}
        {...form.getInputProps("smart.firstCard")}
      />
      <Select
        label={tDeck("option.indicator.label")}
        allowDeselect={false}
        data={deckIndicators.map((value) => ({ value, label: tDeck(`option.indicator.option.${value}`) }))}
        {...form.getInputProps("smart.indicator")}
      />
      <Select
        label={tDeck("option.transition.label")}
        allowDeselect={false}
        data={deckTransitions.map((value) => ({ value, label: tDeck(`option.transition.option.${value}`) }))}
        {...form.getInputProps("smart.transition")}
      />
      <Switch
        label={tDeck("option.showTitle.label")}
        {...form.getInputProps("smart.showTitle", { type: "checkbox" })}
      />
    </Stack>
  );
};

export const DeckEditModal = createModal<ModalProps>(({ actions, innerProps }) => {
  const form = useZodForm(deckEditFormSchema, {
    initialValues: { smart: innerProps.value.smart },
  });

  return (
    <form
      onSubmit={form.onSubmit(({ smart }) => {
        innerProps.onSuccessfulEdit({ ...innerProps.value, smart });
        actions.closeModal();
      })}
    >
      <Stack>
        <DeckFields form={form} initialFocus />
        <ModalFormFooter onCancel={actions.closeModal} />
      </Stack>
    </form>
  );
}).withOptions({
  size: modalSizeForm,
  styles: { title: { overflowWrap: "anywhere" } },
});

export const ContainerEditModal = createModal<ModalProps>(({ actions, innerProps }) => {
  const t = useI18n();
  const tSection = useI18n("section");
  const tCommon = useI18n("common");
  const tDeck = useI18n("section.container.deck");
  const theme = useMantineTheme();
  const { items } = useSectionItems(innerProps.sectionId);
  const [activityCapableKinds, setActivityCapableKinds] = useState<ReadonlySet<WidgetKind>>(() => new Set());

  useEffect(() => {
    let cancelled = false;
    void loadAllWidgetDefinitions().then((definitions) => {
      if (cancelled) return;
      const kinds = [...definitions.entries()]
        .filter(([, definition]) => definition.activitySignal !== undefined)
        .map(([kind]) => kind);
      setActivityCapableKinds(new Set(kinds));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activityCapableItems = items.filter((item) => activityCapableKinds.has(item.kind));
  const form = useZodForm(containerEditFormSchema, {
    mode: "controlled",
    initialValues: {
      ...innerProps.value,
      collapsible:
        innerProps.value.collapsible ||
        (innerProps.value.autoExpand.enabled && innerProps.value.autoExpand.inactiveDisplay === "collapsed"),
    },
  });

  return (
    <form
      onSubmit={form.onSubmit((values) => {
        const newOptions = { ...values };
        if (newOptions.autoExpand.enabled && newOptions.autoExpand.inactiveDisplay === "collapsed") {
          newOptions.collapsible = true;
        }
        innerProps.onSuccessfulEdit(newOptions);
        actions.closeModal();
      })}
    >
      <Stack>
        <TextInput label={tCommon("field.title")} data-autofocus {...form.getInputProps("title")} />
        <Switch
          label={tSection("option.showLabel.label")}
          description={tSection("option.showLabel.description")}
          {...form.getInputProps("showLabel", { type: "checkbox" })}
        />
        <Switch
          label={tSection("option.collapsible.label")}
          description={tSection("option.collapsible.description")}
          {...form.getInputProps("collapsible", { type: "checkbox" })}
          disabled={form.values.autoExpand.enabled && form.values.autoExpand.inactiveDisplay === "collapsed"}
        />
        <Switch
          label={tSection("option.showOpenAll.label")}
          description={tSection("option.showOpenAll.description")}
          {...form.getInputProps("showOpenAll", { type: "checkbox" })}
        />
        <Switch
          label={tSection("option.scrollable.label")}
          description={tSection("option.scrollable.description")}
          {...form.getInputProps("scrollable", { type: "checkbox" })}
        />
        <Switch
          label={tSection("option.autoExpand.label")}
          description={tSection("option.autoExpand.description")}
          disabled={activityCapableItems.length === 0 && !form.values.autoExpand.enabled}
          {...form.getInputProps("autoExpand.enabled", { type: "checkbox" })}
          onChange={(event) => {
            const enabled = event.currentTarget.checked;
            form.setFieldValue("autoExpand.enabled", enabled);
            if (enabled && form.values.autoExpand.inactiveDisplay === "collapsed") {
              form.setFieldValue("collapsible", true);
            }
          }}
        />
        {form.values.autoExpand.enabled && (
          <>
            <Select
              label={tSection("container.option.autoExpand.item.label")}
              placeholder={tSection("container.option.autoExpand.item.placeholder")}
              data={activityCapableItems.map((item) => ({
                value: item.id,
                label: item.advancedOptions.title?.trim() || getWidgetName(item.kind, t),
              }))}
              {...form.getInputProps("autoExpand.itemId")}
            />
            <SegmentedControl
              data={[
                {
                  value: "collapsed",
                  label: tSection("container.option.autoExpand.inactiveDisplay.collapsed"),
                },
                { value: "hidden", label: tSection("container.option.autoExpand.inactiveDisplay.hidden") },
              ]}
              {...form.getInputProps("autoExpand.inactiveDisplay")}
              onChange={(value) => {
                form.setFieldValue("autoExpand.inactiveDisplay", value as "collapsed" | "hidden");
                if (value === "collapsed") form.setFieldValue("collapsible", true);
              }}
            />
            <Switch
              label={tSection("container.option.autoExpand.fitToContent.label")}
              description={
                form.values.smart?.enabled
                  ? tDeck("fitToContentUnavailable")
                  : tSection("container.option.autoExpand.fitToContent.description")
              }
              disabled={form.values.smart?.enabled}
              {...form.getInputProps("autoExpand.fitToContent", { type: "checkbox" })}
            />
          </>
        )}
        {form.values.smart?.enabled && (
          <Fieldset legend={tDeck("option.title")} variant="filled">
            <DeckFields form={form} />
          </Fieldset>
        )}
        <TextMultiSelect
          label={tSection("container.option.customCssClasses.label")}
          {...form.getInputProps("customCssClasses")}
        />
        <ColorInput
          label={tSection("container.option.borderColor.label")}
          format="hex"
          swatches={Object.values(theme.colors).map((color) => color[6])}
          rightSection={
            <CloseButton
              onClick={() => form.setFieldValue("borderColor", "")}
              style={{ display: form.getInputProps("borderColor").value ? undefined : "none" }}
            />
          }
          {...form.getInputProps("borderColor")}
        />
        <ModalFormFooter onCancel={actions.closeModal} />
      </Stack>
    </form>
  );
}).withOptions({
  defaultTitle(t) {
    return t("item.edit.title");
  },
  size: modalSizeForm,
});
