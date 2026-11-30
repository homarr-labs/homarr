"use client";

import { useState } from "react";
import type { FocusEventHandler } from "react";
import {
  Anchor,
  Avatar,
  Button,
  CheckIcon,
  CloseButton,
  Combobox,
  Group,
  Pill,
  PillsInput,
  ScrollArea,
  Stack,
  Text,
  useCombobox,
} from "@mantine/core";

import type { IntegrationKind } from "@homarr/definitions";
import { getIconUrl, getIntegrationName } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";
import { Link } from "@homarr/ui";

import classes from "./widget-integration-select.module.css";

interface WidgetIntegrationSelectProps {
  label: string;
  onChange: (value: string[]) => void;
  value?: string[];
  error?: string;
  onFocus?: FocusEventHandler<HTMLInputElement>;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  canSelectMultiple?: boolean;
  fleetSelection?: boolean;
  data: IntegrationSelectOption[];
  withAsterisk?: boolean;
  onOpenNewIntegration?: () => void;
}
export const WidgetIntegrationSelect = ({
  data,
  onChange,
  value: valueProp,
  label,
  canSelectMultiple = true,
  fleetSelection = false,
  withAsterisk = false,
  onOpenNewIntegration,
  ...props
}: WidgetIntegrationSelectProps) => {
  const tItem = useI18n("item.edit.field.integrations");
  const tIntegration = useI18n("widget.common.integration");
  const tCommon = useI18n("common");
  const tSources = useI18n("widget.healthMonitoring.option.sources");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(false);
  const multiSelectValues = valueProp ?? [];
  const selectedIds = new Set(multiSelectValues);
  const optionsById = new Map<string, IntegrationSelectOption>();
  for (const option of data) {
    if (!optionsById.has(option.id)) optionsById.set(option.id, option);
  }

  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption();
      setSearch("");
    },
    onDropdownOpen: () => combobox.updateSelectedOptionIndex("active"),
  });

  const handleValueSelect = (selectedValue: string) => {
    if (selectedIds.has(selectedValue)) {
      onChange(multiSelectValues.filter((value) => value !== selectedValue));
    } else if (canSelectMultiple) {
      onChange([...multiSelectValues, selectedValue]);
    } else {
      onChange([selectedValue]);
    }

    if (!canSelectMultiple) {
      combobox.closeDropdown();
    }
  };

  const handleValueRemove = (valueToRemove: string) =>
    onChange(multiSelectValues.filter((value) => value !== valueToRemove));

  const collapsible = fleetSelection && multiSelectValues.length > 4;
  let displayedIds = multiSelectValues;
  if (collapsible && !expanded) displayedIds = multiSelectValues.slice(0, 2);
  const values = displayedIds.map((item) => {
    const option = optionsById.get(item);
    if (!option) {
      return (
        <Pill
          key={item}
          withRemoveButton
          onRemove={() => handleValueRemove(item)}
          removeButtonProps={{
            "aria-label": tItem("removeLabel", { name: item }),
            "aria-hidden": false,
            tabIndex: 0,
          }}
        >
          {tIntegration("noData")}: {item}
        </Pill>
      );
    }

    return (
      <IntegrationPill
        key={item}
        option={option}
        onRemove={() => handleValueRemove(item)}
        showRemoveButton={canSelectMultiple}
        removeLabel={tItem("removeLabel", { name: option.name })}
      />
    );
  });

  let matches = data;
  if (fleetSelection) {
    const query = search.trim().toLowerCase();
    if (!combobox.dropdownOpened) matches = [];
    else if (query)
      matches = data.filter((item) =>
        [item.name, item.url, getIntegrationName(item.kind)].some((value) => value.toLowerCase().includes(query)),
      );
  }
  const options = matches.map((item) => {
    const isSelected = selectedIds.has(item.id);
    return (
      <Combobox.Option value={item.id} key={item.id} active={isSelected}>
        <Group gap="sm" align="center">
          {isSelected && <CheckIcon size="var(--mantine-font-size-xs)" />}
          <Group gap={7} align="center">
            <Avatar src={getIconUrl(item.kind)} alt="" size="sm" />
            <Stack gap={0}>
              <span>{item.name}</span>
              <Text size="xs" c="dimmed">
                {item.url}
              </Text>
            </Stack>
          </Group>
        </Group>
      </Combobox.Option>
    );
  });

  let placeholder;
  if (fleetSelection) placeholder = tSources("search");
  else if (values.length === 0) placeholder = tCommon("multiSelect.placeholder");

  return (
    <Combobox store={combobox} onOptionSubmit={handleValueSelect}>
      <Combobox.DropdownTarget>
        <PillsInput
          inputWrapperOrder={["label", "input", "description", "error"]}
          description={
            <>
              {onOpenNewIntegration ? (
                <Text size="xs" span>
                  <Anchor
                    size="xs"
                    c="light-dark(var(--mantine-primary-color-8), var(--mantine-primary-color-3))"
                    component="button"
                    type="button"
                    onClick={onOpenNewIntegration}
                  >
                    {tCommon("action.create")}
                  </Anchor>
                </Text>
              ) : (
                <Text size="xs" span>
                  <Anchor
                    size="xs"
                    c="light-dark(var(--mantine-primary-color-8), var(--mantine-primary-color-3))"
                    component={Link}
                    target="_blank"
                    href="/manage/integrations"
                  >
                    {tIntegration("manage")}
                  </Anchor>
                </Text>
              )}
              {fleetSelection && data.length > 1 && (
                <Group component="span" gap="xs" mt={4}>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="default"
                    disabled={data.every(({ id }) => selectedIds.has(id))}
                    onClick={() => onChange([...new Set([...multiSelectValues, ...optionsById.keys()])])}
                  >
                    {tSources("selectAll")}
                  </Button>
                  <Button
                    type="button"
                    size="compact-xs"
                    variant="default"
                    disabled={multiSelectValues.length === 0}
                    onClick={() => onChange([])}
                  >
                    {tSources("clear")}
                  </Button>
                </Group>
              )}
            </>
          }
          pointer
          onClick={() => combobox.openDropdown()}
          label={label}
          withAsterisk={withAsterisk}
          {...props}
        >
          <Pill.Group>
            {values}
            {collapsible && (
              <Button
                size="compact-xs"
                variant="default"
                type="button"
                aria-expanded={expanded}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  combobox.closeDropdown();
                  setExpanded(!expanded);
                }}
              >
                {expanded
                  ? tSources("collapse")
                  : tSources("more", { count: multiSelectValues.length - displayedIds.length })}
              </Button>
            )}

            <Combobox.EventsTarget withExpandedAttribute={fleetSelection}>
              <PillsInput.Field
                readOnly={!fleetSelection}
                value={search}
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                  combobox.openDropdown();
                  combobox.updateSelectedOptionIndex();
                }}
                aria-label={label}
                placeholder={placeholder}
                onFocus={() => combobox.openDropdown()}
                onBlur={() => combobox.closeDropdown()}
                onKeyDown={(event) => {
                  if (!fleetSelection && ["ArrowDown", "Enter", " "].includes(event.key)) {
                    event.preventDefault();
                    combobox.openDropdown();
                    return;
                  }
                  if (event.key === "Escape") {
                    combobox.closeDropdown();
                    return;
                  }
                  if (
                    event.key === "Backspace" &&
                    search.length === 0 &&
                    canSelectMultiple &&
                    multiSelectValues.length > 0
                  ) {
                    event.preventDefault();
                    const lastValue = multiSelectValues.at(-1);
                    if (lastValue) handleValueRemove(lastValue);
                  }
                }}
              />
            </Combobox.EventsTarget>
          </Pill.Group>
        </PillsInput>
      </Combobox.DropdownTarget>

      <Combobox.Dropdown>
        <ScrollArea.Autosize mah="min(320px, 45dvh)" type="auto" scrollbars="y">
          <Combobox.Options>
            {options.length >= 1 ? (
              options
            ) : (
              <Text p={4} size="sm" ta="center" c="var(--mantine-color-dimmed)">
                {tIntegration("noData")}
              </Text>
            )}
          </Combobox.Options>
        </ScrollArea.Autosize>
      </Combobox.Dropdown>
    </Combobox>
  );
};

export interface IntegrationSelectOption {
  id: string;
  name: string;
  url: string;
  kind: IntegrationKind;
  permissions?: {
    hasUseAccess: boolean;
    hasInteractAccess: boolean;
    hasFullAccess: boolean;
  };
}

interface IntegrationPillProps {
  option: IntegrationSelectOption;
  onRemove: () => void;
  showRemoveButton: boolean;
  removeLabel: string;
}

const IntegrationPill = ({ option, onRemove, showRemoveButton, removeLabel }: IntegrationPillProps) => (
  <Group align="center" wrap="nowrap" gap={0} className={classes.pill} mih={24} pr={!showRemoveButton ? 10 : undefined}>
    <Avatar src={getIconUrl(option.kind)} alt="" size={14} mr={6} />
    <Text span size="xs" lh={1} fw={500}>
      {option.name}
    </Text>
    {showRemoveButton && (
      <CloseButton
        onClick={(event) => {
          event.stopPropagation();
          onRemove();
        }}
        aria-label={removeLabel}
        variant="transparent"
        color="gray"
        size={24}
        iconSize={14}
      />
    )}
  </Group>
);
