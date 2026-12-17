"use client";

import type { FocusEventHandler, KeyboardEventHandler, ReactNode } from "react";
import { startTransition, useCallback, useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Box,
  Button,
  CloseButton,
  Combobox,
  Group,
  Image,
  InputBase,
  Loader,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  useCombobox,
} from "@mantine/core";
import { useDebouncedValue, useUncontrolled } from "@mantine/hooks";
import {
  IconCheck,
  IconCloud,
  IconMoodEmpty,
  IconPhoto,
  IconPhotoOff,
  IconSearchOff,
  IconUpload,
  IconWorldWww,
} from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { supportedLanguages } from "@homarr/translation";
import { useI18n } from "@homarr/translation/client";

import { UploadMedia } from "../upload-media/upload-media";
import { arrangeIconPickerSections, isDirectImageUrl, isHttpUrl, isImageSource, isSvgImage } from "./icon-picker.utils";
import classes from "./icon-picker.module.css";

interface IconPickerProps {
  value?: string;
  onChange: (iconUrl: string) => void;
  error?: string | null;
  onFocus?: FocusEventHandler;
  onBlur?: FocusEventHandler;
  label?: string;
  description?: ReactNode;
  placeholder?: string;
  suggestedSearch?: string | null;
  /** Website whose own icon is offered as a suggestion, usually the URL of the app being created */
  faviconSourceUrl?: string | null;
  withAsterisk?: boolean;
}

interface DirectPreview {
  url: string | null;
  status: "loading" | "ready" | "error";
}

export const IconPicker = ({
  value: propsValue,
  onChange,
  error,
  onFocus,
  onBlur,
  withAsterisk = true,
  label,
  description,
  placeholder,
  suggestedSearch,
  faviconSourceUrl,
}: IconPickerProps) => {
  const [value, setValue] = useUncontrolled({ value: propsValue, onChange, defaultValue: "" });
  const [draft, setDraft] = useState(propsValue ?? "");
  const [hasEdited, setHasEdited] = useState(false);
  // The option the user navigated to is remembered by its URL and not by its position,
  // because the list grows while the dropdown is open, for example when the detected
  // website icon arrives. A position would then point at a different option than the
  // one the user actually highlighted.
  const [keyboardSelectedUrl, setKeyboardSelectedUrl] = useState<string | null>(null);
  const { data: session } = useSession();
  const tCommon = useI18n("common");
  const [debouncedDraft] = useDebouncedValue(draft, 150);

  const directUrl = isDirectImageUrl(draft) ? draft.trim() : null;
  const [preview, setPreview] = useState<DirectPreview>({ url: directUrl, status: "loading" });
  if (preview.url !== directUrl) {
    setPreview({ url: directUrl, status: "loading" });
  }
  const isCommittedValueDraft = debouncedDraft === (value ?? "");
  const searchText = directUrl !== null || isCommittedValueDraft ? "" : debouncedDraft.trim();
  const canUpload = session?.user.permissions.includes("media-upload") ?? false;
  const canDetectFavicon = session?.user.permissions.includes("app-create") ?? false;

  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
    onDropdownOpen: () => combobox.updateSelectedOptionIndex("active"),
  });

  const query = clientApi.icon.findIcons.useQuery(
    { searchText, limitPerGroup: 24 },
    {
      enabled: combobox.dropdownOpened && directUrl === null,
      placeholderData: (previous) => previous,
      trpc: { abortOnUnmount: true },
    },
  );
  const faviconSource = faviconSourceUrl?.trim() ?? "";
  const faviconPage = isHttpUrl(faviconSource) ? new URL(faviconSource) : null;
  const faviconHostname = faviconPage?.hostname ?? null;
  // Detecting the icon reaches out to the website, so it only happens while the user
  // actually browses for an image and not on every keystroke in the URL field. The input
  // of a query travels in the request url, which proxies write to their access logs, so
  // credentials, query and fragment of the app url stay in the browser.
  const faviconQuery = clientApi.icon.detectFavicon.useQuery(
    { href: faviconPage === null ? "" : `${faviconPage.origin}${faviconPage.pathname}` },
    { enabled: canDetectFavicon && faviconPage !== null && combobox.dropdownOpened, retry: false },
  );
  const detectedFaviconUrl = faviconQuery.data?.url ?? null;

  useEffect(() => {
    setDraft(value ?? "");
    setHasEdited(false);
  }, [value]);

  const sections = useMemo(
    () => arrangeIconPickerSections(query.data?.icons ?? [], searchText),
    [query.data?.icons, searchText],
  );
  const detectedFavicon = useMemo(() => {
    if (!canDetectFavicon || detectedFaviconUrl === null || faviconHostname === null) return null;
    return { url: detectedFaviconUrl, hostname: faviconHostname };
  }, [canDetectFavicon, detectedFaviconUrl, faviconHostname]);
  const orderedOptions = useMemo(() => {
    const options: { url: string }[] = [];
    if (detectedFavicon) options.push(detectedFavicon);
    if (directUrl === null) options.push(...sections.local, ...sections.svg, ...sections.other);
    return options;
  }, [detectedFavicon, directUrl, sections.local, sections.svg, sections.other]);
  const totalOptions = sections.local.length + sections.svg.length + sections.other.length;
  const keyboardIndex = useMemo(
    () =>
      keyboardSelectedUrl === null ? -1 : orderedOptions.findIndex((option) => option.url === keyboardSelectedUrl),
    [keyboardSelectedUrl, orderedOptions],
  );

  // Mantine marks the highlighted option by its position, so the mark is moved along
  // whenever options are inserted before the one the user navigated to.
  const { selectOption: selectComboboxOption } = combobox;
  useEffect(() => {
    if (keyboardIndex >= 0) {
      selectComboboxOption(keyboardIndex);
    }
  }, [keyboardIndex, selectComboboxOption]);

  const commitValue = (nextValue: string) => {
    startTransition(() => {
      setValue(nextValue);
      setDraft(nextValue);
      setHasEdited(false);
      setKeyboardSelectedUrl(null);
    });
  };

  const clearValue = () => {
    commitValue("");
    combobox.openDropdown("keyboard");
  };

  const openWithSuggestedSearch = () => {
    if (!draft && !value && !hasEdited && suggestedSearch?.trim()) {
      setDraft(suggestedSearch.trim());
    }
    combobox.openDropdown();
  };

  const handleKeyDown: KeyboardEventHandler<HTMLInputElement> = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Backspace") {
      event.preventDefault();
      clearValue();
      return;
    }

    if (event.key === "Escape") {
      setDraft(value ?? "");
      setHasEdited(false);
      combobox.closeDropdown("keyboard");
      return;
    }

    if (orderedOptions.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      combobox.openDropdown("keyboard");
      const nextIndex =
        event.key === "ArrowDown"
          ? keyboardIndex >= orderedOptions.length - 1
            ? 0
            : keyboardIndex + 1
          : keyboardIndex <= 0
            ? orderedOptions.length - 1
            : keyboardIndex - 1;
      setKeyboardSelectedUrl(orderedOptions[nextIndex]?.url ?? null);
      return;
    }

    if (event.key === "Enter") {
      if (keyboardIndex >= 0 && orderedOptions[keyboardIndex]) {
        event.preventDefault();
        commitValue(orderedOptions[keyboardIndex].url);
        combobox.closeDropdown("keyboard");
      } else if (isImageSource(draft)) {
        event.preventDefault();
        commitValue(draft.trim());
        combobox.closeDropdown("keyboard");
      }
    }
  };

  const renderIconOptions = (icons: typeof sections.local) => (
    <SimpleGrid className={classes.iconGrid} spacing={6} verticalSpacing={6}>
      {icons.map((icon) => (
        <Tooltip key={icon.id} label={`${icon.name} · ${icon.repositorySlug}`} openDelay={500}>
          <Combobox.Option
            value={icon.url}
            aria-label={icon.name}
            active={icon.url === value || icon.url === keyboardSelectedUrl}
            className={classes.iconOption}
          >
            <Image src={icon.url} alt="" w={30} h={30} fit="contain" fallbackSrc="/logo/logo.png" />
            {isSvgImage(icon.url) && <span className={classes.formatBadge}>SVG</span>}
          </Combobox.Option>
        </Tooltip>
      ))}
    </SimpleGrid>
  );

  const renderDetectedFavicon = () => {
    if (!detectedFavicon) {
      return null;
    }

    return (
      <Box p="xs" pb={0}>
        <PickerSection icon={<IconWorldWww size={15} />} label={tCommon("iconPicker.websiteIcon")}>
          <SimpleGrid className={classes.iconGrid} spacing={6} verticalSpacing={6}>
            <Tooltip label={detectedFavicon.hostname} openDelay={500}>
              <Combobox.Option
                value={detectedFavicon.url}
                aria-label={detectedFavicon.hostname}
                active={detectedFavicon.url === value || detectedFavicon.url === keyboardSelectedUrl}
                className={classes.iconOption}
              >
                <Image src={detectedFavicon.url} alt="" w={30} h={30} fit="contain" fallbackSrc="/logo/logo.png" />
              </Combobox.Option>
            </Tooltip>
          </SimpleGrid>
        </PickerSection>
      </Box>
    );
  };

  const renderSearchResults = () => {
    if (query.isError) {
      return (
        <PickerMessage
          icon={<IconSearchOff size={22} />}
          title={tCommon("iconPicker.error")}
          action={
            <Button size="xs" variant="default" onClick={() => query.refetch()}>
              {tCommon("action.tryAgain")}
            </Button>
          }
        />
      );
    }

    if (query.isLoading) {
      return (
        <SimpleGrid className={classes.iconGrid} spacing={6} verticalSpacing={6} p="xs">
          {Array.from({ length: 12 }, (_, index) => (
            <Skeleton key={index} height={52} radius="md" />
          ))}
        </SimpleGrid>
      );
    }

    if (totalOptions === 0) {
      return (
        <PickerMessage
          icon={<IconMoodEmpty size={22} />}
          title={tCommon("iconPicker.noResults", { search: debouncedDraft.trim() })}
        />
      );
    }

    return (
      <Stack gap="sm" p="xs">
        {sections.local.length > 0 && (
          <PickerSection icon={<IconPhoto size={15} />} label={tCommon("iconPicker.localImages")}>
            {renderIconOptions(sections.local)}
          </PickerSection>
        )}
        {sections.svg.length > 0 && (
          <PickerSection label={tCommon("iconPicker.svgIcons")} badge="SVG">
            {renderIconOptions(sections.svg)}
          </PickerSection>
        )}
        {sections.other.length > 0 && (
          <PickerSection icon={<IconCloud size={15} />} label={tCommon("iconPicker.otherImages")}>
            {renderIconOptions(sections.other)}
          </PickerSection>
        )}
      </Stack>
    );
  };

  const settlePreview = useCallback(
    (status: "ready" | "error") => {
      setPreview((current) => {
        if (current.url !== directUrl || current.status === status) return current;
        return { ...current, status };
      });
    },
    [directUrl],
  );

  const settleCachedPreview = useCallback(
    (image: HTMLImageElement | null) => {
      // A saved image can finish loading before the input hydrates.
      if (image?.complete) settlePreview(image.naturalWidth > 0 ? "ready" : "error");
    },
    [settlePreview],
  );

  const leftSection = (() => {
    if (directUrl) {
      if (preview.status === "error") return <IconPhotoOff size={17} color="var(--mantine-color-red-6)" />;

      // The input owns the preview so it can finish loading while the dropdown is closed.
      return (
        <Box pos="relative" display="grid" style={{ placeItems: "center" }}>
          {preview.status === "loading" && <Loader size={15} className={classes.previewLoader} />}
          <Image
            key={directUrl}
            ref={settleCachedPreview}
            src={directUrl}
            alt=""
            w={22}
            h={22}
            fit="contain"
            style={{ visibility: preview.status === "loading" ? "hidden" : undefined }}
            onLoad={() => settlePreview("ready")}
            onError={() => settlePreview("error")}
          />
        </Box>
      );
    }
    if (shouldShowPreview(value)) {
      return <Image src={value} alt="" w={22} h={22} fit="contain" />;
    }
    return <IconPhoto size={17} stroke={1.5} />;
  })();

  const placeholderText =
    placeholder ??
    (query.data
      ? tCommon("iconPicker.header", { countIcons: String(query.data.countIcons) })
      : tCommon("iconPicker.headerLoading"));
  const inputDescription = description === undefined ? tCommon("iconPicker.description") : description;

  return (
    <Combobox
      store={combobox}
      withinPortal
      resetSelectionOnOptionHover
      onOptionSubmit={(url) => {
        commitValue(url);
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target withExpandedAttribute>
        <InputBase
          flex={1}
          leftSection={leftSection}
          rightSection={
            <Group gap={2} wrap="nowrap">
              {canUpload && (
                <UploadMedia
                  onSuccess={(medias) => {
                    const first = medias.at(0);
                    if (!first) return;
                    commitValue(first.url);
                    combobox.closeDropdown();
                  }}
                >
                  {({ onClick, loading }) => (
                    <Tooltip label={tCommon("iconPicker.uploadImage")}>
                      <ActionIcon
                        onClick={(event) => {
                          event.stopPropagation();
                          onClick();
                        }}
                        loading={loading}
                        size="sm"
                        variant="subtle"
                        aria-label={tCommon("iconPicker.uploadImage")}
                      >
                        <IconUpload size={16} stroke={1.5} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </UploadMedia>
              )}
              {(draft || value) && (
                <CloseButton
                  size="sm"
                  aria-label={tCommon("iconPicker.clear")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={clearValue}
                />
              )}
              {query.isFetching && !directUrl ? <Loader size={14} /> : <Combobox.Chevron />}
            </Group>
          }
          rightSectionWidth={canUpload ? 86 : 56}
          rightSectionPointerEvents="all"
          value={draft}
          onChange={(event) => {
            const nextValue = event.currentTarget.value;
            setDraft(nextValue);
            setHasEdited(true);
            setKeyboardSelectedUrl(null);
            combobox.openDropdown("keyboard");
            combobox.updateSelectedOptionIndex();

            if (!nextValue) {
              setValue("");
            } else if (isImageSource(nextValue)) {
              setValue(nextValue.trim());
            }
          }}
          onKeyDown={handleKeyDown}
          onClick={openWithSuggestedSearch}
          onFocus={(event) => {
            onFocus?.(event);
            openWithSuggestedSearch();
          }}
          onBlur={(event) => {
            onBlur?.(event);
            combobox.closeDropdown();
            setDraft(value ?? "");
            setHasEdited(false);
          }}
          withAsterisk={withAsterisk}
          error={error}
          label={label ?? tCommon("iconPicker.label")}
          description={inputDescription}
          styles={{
            description: { color: "var(--mantine-color-text)" },
            input: { color: "var(--mantine-color-text)" },
            error: { color: "light-dark(var(--mantine-color-red-9), var(--mantine-color-red-2))" },
          }}
          placeholder={placeholderText}
          autoComplete="off"
          spellCheck={false}
        />
      </Combobox.Target>

      <Combobox.Dropdown className={classes.dropdown}>
        <Combobox.Options className={classes.options} aria-label={tCommon("iconPicker.results")}>
          {renderDetectedFavicon()}
          {directUrl ? (
            <Paper p="sm" m="xs" className={classes.urlPreview}>
              <Group wrap="nowrap" align="center">
                <Box className={classes.previewFrame}>
                  {preview.status === "loading" && <Loader size={18} className={classes.previewLoader} />}
                  {preview.status === "error" ? (
                    <ThemeIcon variant="light" color="red" size={40}>
                      <IconPhotoOff size={21} />
                    </ThemeIcon>
                  ) : (
                    <Image src={directUrl} alt="" w={40} h={40} fit="contain" data-testid="direct-url-preview" />
                  )}
                </Box>
                <Box flex={1} miw={0}>
                  <Text size="sm" fw={600}>
                    {preview.status === "error"
                      ? tCommon("iconPicker.urlError")
                      : preview.status === "ready"
                        ? tCommon("iconPicker.urlReady")
                        : tCommon("iconPicker.urlLoading")}
                  </Text>
                  <Text size="xs" truncate>
                    {directUrl}
                  </Text>
                </Box>
                {preview.status === "ready" && (
                  <ThemeIcon variant="light" color="green" size="sm" aria-hidden>
                    <IconCheck size={14} />
                  </ThemeIcon>
                )}
              </Group>
            </Paper>
          ) : (
            combobox.dropdownOpened && renderSearchResults()
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
};

interface PickerSectionProps {
  label: string;
  icon?: React.ReactNode;
  badge?: string;
  children: React.ReactNode;
}

const PickerSection = ({ label, icon, badge, children }: PickerSectionProps) => (
  <Stack gap={6}>
    <Group gap={6} px={2}>
      {icon}
      <Text size="xs" fw={600}>
        {label}
      </Text>
      {badge && <span className={classes.sectionBadge}>{badge}</span>}
    </Group>
    {children}
  </Stack>
);

interface PickerMessageProps {
  icon: React.ReactNode;
  title: string;
  action?: React.ReactNode;
}

const PickerMessage = ({ icon, title, action }: PickerMessageProps) => (
  <Stack align="center" gap="xs" p="lg" ta="center">
    <ThemeIcon variant="light" color="gray" size="lg">
      {icon}
    </ThemeIcon>
    <Text size="sm">{title}</Text>
    {action}
  </Stack>
);

const localizationPathRegex = new RegExp(`^/?(${supportedLanguages.join("|")})(/.*)?$`, "i");
const shouldShowPreview = (value: string | null | undefined): value is string => {
  if (!value) return false;
  return !localizationPathRegex.test(value);
};
