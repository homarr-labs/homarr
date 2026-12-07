import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { MantineProvider } from "@mantine/core";

import type { Root } from "react-dom/client";
import type { IconGroup } from "./icon-picker.utils";

const { findIconsQuery, detectFaviconQuery, refetch, uploadSelection, sessionPermissions } = vi.hoisted(() => ({
  findIconsQuery: vi.fn(),
  detectFaviconQuery: vi.fn(),
  refetch: vi.fn(),
  uploadSelection: vi.fn(),
  sessionPermissions: { current: [] as string[] },
}));

interface QueryData {
  icons: IconGroup[];
  countIcons: number;
}

const emptyResult: QueryData = { icons: [], countIcons: 11_000 };
let queryResult: {
  data?: QueryData;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
};
let faviconResult: { data?: { url: string | null } };

vi.mock("@homarr/api/client", () => ({
  clientApi: {
    icon: {
      findIcons: {
        useQuery: (input: { searchText: string; limitPerGroup: number }, options: { enabled: boolean }) => {
          findIconsQuery(input, options);
          return { ...queryResult, refetch };
        },
      },
      detectFavicon: {
        useQuery: (input: { href: string }, options: { enabled: boolean }) => {
          detectFaviconQuery(input, options);
          return options.enabled ? faviconResult : {};
        },
      },
    },
  },
}));
vi.mock("@homarr/auth/client", () => ({
  useSession: () => ({ data: { user: { permissions: sessionPermissions.current } } }),
}));
vi.mock("@homarr/translation", () => ({ supportedLanguages: [] }));
vi.mock("@homarr/translation/client", () => ({
  useI18n: () => (key: string, params?: Record<string, string>) =>
    params ? `${key}:${Object.values(params).join(",")}` : key,
}));
vi.mock("../upload-media/upload-media", () => ({
  UploadMedia: ({
    children,
    onSuccess,
  }: {
    children: (props: object) => unknown;
    onSuccess: (medias: unknown) => void;
  }) =>
    children({
      loading: false,
      onClick: () => {
        uploadSelection();
        onSuccess([{ id: "uploaded", url: "/api/user-medias/uploaded" }]);
      },
    }),
}));

import { IconPicker } from "./icon-picker";

const directImageUrl = "https://cdn.example.com/shopify.svg";

const iconGroups = [
  {
    id: "remote",
    slug: "dashboard-icons",
    icons: [
      { id: "png", name: "shopify.png", url: "https://cdn.example.com/shopify.png" },
      { id: "svg", name: "shopify.svg", url: "https://cdn.example.com/shopify.svg" },
    ],
  },
  {
    id: "local",
    slug: "local",
    icons: [{ id: "local-icon", name: "my-shop.png", url: "/api/user-medias/local-icon" }],
  },
];

const setInputValue = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Input value setter was not found");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const pressKey = (input: HTMLInputElement, key: string, init?: KeyboardEventInit) => {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
};

const focusInput = async (input: HTMLInputElement) => {
  await act(async () => input.focus());
};

const advanceDebounce = async () => {
  await act(async () => vi.advanceTimersByTimeAsync(300));
};

describe("IconPicker", () => {
  let container: HTMLDivElement;
  let root: Root;
  let rerenderPicker: () => Promise<void>;

  beforeAll(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, writable: true });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (media: string) => ({
        matches: false,
        media,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: () => undefined, writable: true });
  });

  beforeEach(() => {
    vi.useFakeTimers();
    findIconsQuery.mockClear();
    detectFaviconQuery.mockClear();
    refetch.mockClear();
    uploadSelection.mockClear();
    sessionPermissions.current = ["app-create"];
    queryResult = { data: emptyResult, isLoading: false, isFetching: false, isError: false };
    faviconResult = { data: undefined };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.querySelectorAll("[data-combobox-dropdown]").forEach((element) => element.remove());
    vi.useRealTimers();
  });

  const renderPicker = async (
    onChange: (value: string) => void,
    props: Partial<React.ComponentProps<typeof IconPicker>> = {},
  ) => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    rerenderPicker = async () => {
      await act(async () => {
        root.render(createElement(MantineProvider, null, createElement(IconPicker, { value: "", onChange, ...props })));
      });
    };
    await rerenderPicker();
    const input = container.querySelector("input");
    if (!input) throw new Error("Icon picker input was not rendered");
    return input;
  };

  const getInputPreview = () => {
    const image = container.querySelector<HTMLImageElement>('[data-position="left"] img');
    if (!image) throw new Error("Image was not rendered in the input preview");
    return image;
  };

  test("clears an existing value without restoring it", async () => {
    const onChange = vi.fn();
    const input = await renderPicker(onChange, { value: directImageUrl });

    await act(async () => setInputValue(input, ""));

    expect(onChange).toHaveBeenCalledWith("");
    expect(input.value).toBe("");
  });

  test.each([{ metaKey: true }, { ctrlKey: true }])(
    "clears the entire value with a line-delete shortcut",
    async (modifier) => {
      const onChange = vi.fn();
      const input = await renderPicker(onChange, { value: directImageUrl });

      await act(async () => pressKey(input, "Backspace", modifier));

      expect(onChange).toHaveBeenCalledWith("");
      expect(input.value).toBe("");
    },
  );

  test("debounces repository searches", async () => {
    const input = await renderPicker(vi.fn());
    findIconsQuery.mockClear();

    await act(async () => setInputValue(input, "shopify"));
    expect(findIconsQuery.mock.calls.some(([query]) => query.searchText === "shopify")).toBe(false);

    await advanceDebounce();
    expect(findIconsQuery.mock.calls.some(([query]) => query.searchText === "shopify")).toBe(true);
  });

  test("pre-searches the suggested app name when opened", async () => {
    const input = await renderPicker(vi.fn(), { suggestedSearch: "Jellyfin" });

    await focusInput(input);
    expect(input.value).toBe("Jellyfin");
    await advanceDebounce();

    expect(findIconsQuery.mock.calls.some(([query]) => query.searchText === "Jellyfin")).toBe(true);
  });

  test("shows local images before SVG and raster library images", async () => {
    queryResult = { data: { icons: iconGroups, countIcons: 3 }, isLoading: false, isFetching: false, isError: false };
    const input = await renderPicker(vi.fn());

    await focusInput(input);
    const content = document.body.textContent ?? "";

    expect(document.body.querySelector('[role="listbox"]')?.getAttribute("aria-label")).toBe("iconPicker.results");
    expect(content.indexOf("iconPicker.localImages")).toBeLessThan(content.indexOf("iconPicker.svgIcons"));
    expect(content.indexOf("iconPicker.svgIcons")).toBeLessThan(content.indexOf("iconPicker.otherImages"));
  });

  test("selects a library image with a pointer", async () => {
    queryResult = { data: { icons: iconGroups, countIcons: 3 }, isLoading: false, isFetching: false, isError: false };
    const onChange = vi.fn();
    const input = await renderPicker(onChange);
    await focusInput(input);

    const option = document.body.querySelector<HTMLElement>(
      '[data-combobox-option][value="/api/user-medias/local-icon"]',
    );
    if (!option) throw new Error("Local image option was not rendered");
    await act(async () => option.click());

    expect(onChange).toHaveBeenCalledWith("/api/user-medias/local-icon");
    expect(input.value).toBe("/api/user-medias/local-icon");
  });

  test("selects a library image with the keyboard", async () => {
    queryResult = { data: { icons: iconGroups, countIcons: 3 }, isLoading: false, isFetching: false, isError: false };
    const onChange = vi.fn();
    const input = await renderPicker(onChange);
    await focusInput(input);

    await act(async () => pressKey(input, "ArrowDown"));
    await act(async () => pressKey(input, "Enter"));

    expect(onChange).toHaveBeenCalledWith("/api/user-medias/local-icon");
  });

  test("finishes previewing a library image after selection closes the dropdown", async () => {
    queryResult = { data: { icons: iconGroups, countIcons: 3 }, isLoading: false, isFetching: false, isError: false };
    const onChange = vi.fn();
    const input = await renderPicker(onChange);
    await focusInput(input);

    const option = document.body.querySelector<HTMLElement>(`[data-combobox-option][value="${directImageUrl}"]`);
    if (!option) throw new Error("Library image option was not rendered");
    await act(async () => option.click());

    expect(onChange).toHaveBeenCalledWith(directImageUrl);
    expect(input.value).toBe(directImageUrl);
    expect(input.getAttribute("aria-expanded")).toBe("false");

    const preview = getInputPreview();
    expect(preview.getAttribute("src")).toBe(directImageUrl);
    expect(preview.style.visibility).toBe("hidden");
    await act(async () => preview.dispatchEvent(new Event("load")));
    expect(preview.style.visibility).toBe("");
    expect(container.querySelector('[data-position="left"] .mantine-Loader-root')).toBeNull();
  });

  test.each([0, 96])("settles a saved image that is already complete at mount (width %i)", async (naturalWidth) => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(naturalWidth);
    try {
      const input = await renderPicker(vi.fn(), { value: directImageUrl });

      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(container.querySelector('[data-position="left"] .mantine-Loader-root')).toBeNull();
      if (naturalWidth > 0) {
        expect(getInputPreview().style.visibility).toBe("");
      } else {
        expect(container.querySelector('[data-position="left"] .tabler-icon-photo-off')).not.toBeNull();
      }
    } finally {
      complete.mockRestore();
      width.mockRestore();
    }
  });

  test("keeps a direct URL visible and reports a successful preview", async () => {
    const onChange = vi.fn();
    const input = await renderPicker(onChange);

    await act(async () => setInputValue(input, directImageUrl));

    expect(onChange).toHaveBeenCalledWith(directImageUrl);
    expect(input.value).toBe(directImageUrl);
    expect(findIconsQuery.mock.calls.at(-1)?.[1]).toMatchObject({ enabled: false });
    expect(document.body.textContent).toContain("iconPicker.urlLoading");

    expect(document.body.querySelector('[data-testid="direct-url-preview"]')).not.toBeNull();
    const preview = getInputPreview();
    await act(async () => preview.dispatchEvent(new Event("load")));
    expect(document.body.textContent).toContain("iconPicker.urlReady");
  });

  test("keeps a failed direct URL editable and shows an error", async () => {
    const input = await renderPicker(vi.fn());
    await act(async () => setInputValue(input, "https://invalid.example/image.png"));

    const preview = getInputPreview();
    await act(async () => preview.dispatchEvent(new Event("error")));

    expect(input.value).toBe("https://invalid.example/image.png");
    expect(document.body.textContent).toContain("iconPicker.urlError");
    expect(container.querySelector('[data-position="left"] .tabler-icon-photo-off')).not.toBeNull();
  });

  test("ignores late load and error events from a replaced preview", async () => {
    const input = await renderPicker(vi.fn());
    await act(async () => setInputValue(input, directImageUrl));
    const previousPreview = getInputPreview();

    const nextUrl = "https://cdn.example.com/shopify.png";
    await act(async () => setInputValue(input, nextUrl));
    const currentPreview = getInputPreview();
    expect(currentPreview.getAttribute("src")).toBe(nextUrl);
    expect(previousPreview.isConnected).toBe(false);

    await act(async () => previousPreview.dispatchEvent(new Event("load")));
    expect(document.body.textContent).toContain("iconPicker.urlLoading");

    await act(async () => currentPreview.dispatchEvent(new Event("load")));
    await act(async () => previousPreview.dispatchEvent(new Event("error")));
    expect(currentPreview.style.visibility).toBe("");
    expect(document.body.textContent).toContain("iconPicker.urlReady");
  });

  test("restores the committed value when an unfinished search is cancelled", async () => {
    const input = await renderPicker(vi.fn(), { value: directImageUrl });

    await act(async () => setInputValue(input, "unfinished search"));
    await act(async () => pressKey(input, "Escape"));

    expect(input.value).toBe(directImageUrl);
  });

  test("offers retry when the repository search fails", async () => {
    queryResult = { data: undefined, isLoading: false, isFetching: false, isError: true };
    const input = await renderPicker(vi.fn());
    await focusInput(input);

    const retry = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent === "action.tryAgain",
    );
    if (!retry) throw new Error("Retry button was not rendered");
    await act(async () => retry.click());

    expect(refetch).toHaveBeenCalledOnce();
  });

  test("offers the icon detected for the website of the app", async () => {
    faviconResult = { data: { url: "https://app.example.com/favicon.ico" } };
    const onChange = vi.fn();
    const input = await renderPicker(onChange, { faviconSourceUrl: "https://app.example.com" });
    await focusInput(input);

    expect(detectFaviconQuery.mock.calls.at(-1)?.[0]).toEqual({ href: "https://app.example.com/" });
    expect(document.body.textContent).toContain("iconPicker.websiteIcon");

    const option = document.body.querySelector<HTMLElement>(
      '[data-combobox-option][value="https://app.example.com/favicon.ico"]',
    );
    if (!option) throw new Error("Website icon option was not rendered");
    await act(async () => option.click());

    expect(onChange).toHaveBeenCalledWith("https://app.example.com/favicon.ico");
  });

  test("offers the website icon suggestion alongside an app's existing remote icon", async () => {
    faviconResult = { data: { url: "https://app.example.com/favicon.ico" } };
    const input = await renderPicker(vi.fn(), {
      value: directImageUrl,
      faviconSourceUrl: "https://app.example.com",
    });

    await focusInput(input);

    expect(detectFaviconQuery.mock.calls.at(-1)?.[1]).toMatchObject({ enabled: true });
    expect(document.body.textContent).toContain("iconPicker.websiteIcon");
    // The current icon is still previewed alongside the suggestion, not replaced by it.
    expect(document.body.querySelector('[data-testid="direct-url-preview"]')).not.toBeNull();
  });

  test("keeps the keyboard selection on the same image when the website icon arrives later", async () => {
    queryResult = { data: { icons: iconGroups, countIcons: 3 }, isLoading: false, isFetching: false, isError: false };
    const onChange = vi.fn();
    const input = await renderPicker(onChange, { faviconSourceUrl: "https://app.example.com" });
    await focusInput(input);

    await act(async () => pressKey(input, "ArrowDown"));
    expect(document.body.querySelector("[data-combobox-selected]")?.getAttribute("value")).toBe(
      "/api/user-medias/local-icon",
    );

    // The detection answers only after the user already navigated, which puts the website
    // icon in front of the library images and moves every one of them one position down.
    faviconResult = { data: { url: "https://app.example.com/favicon.ico" } };
    await rerenderPicker();

    expect(document.body.textContent).toContain("iconPicker.websiteIcon");
    expect(document.body.querySelector("[data-combobox-selected]")?.getAttribute("value")).toBe(
      "/api/user-medias/local-icon",
    );

    await act(async () => pressKey(input, "Enter"));

    expect(onChange).toHaveBeenCalledWith("/api/user-medias/local-icon");
    expect(onChange).not.toHaveBeenCalledWith("https://app.example.com/favicon.ico");
  });

  test("sends neither credentials nor the query of the app url to the server", async () => {
    const input = await renderPicker(vi.fn(), {
      faviconSourceUrl: "https://admin:secret@app.example.com/home?token=abc#section",
    });
    await focusInput(input);

    expect(detectFaviconQuery.mock.calls.at(-1)?.[0]).toEqual({ href: "https://app.example.com/home" });
  });

  test("detects the website icon only while the dropdown is open", async () => {
    const input = await renderPicker(vi.fn(), { faviconSourceUrl: "https://app.example.com" });

    expect(detectFaviconQuery.mock.calls.at(-1)?.[1]).toMatchObject({ enabled: false });

    await focusInput(input);
    expect(detectFaviconQuery.mock.calls.at(-1)?.[1]).toMatchObject({ enabled: true });
  });

  test("does not detect a website icon without a website", async () => {
    const input = await renderPicker(vi.fn());
    await focusInput(input);

    expect(detectFaviconQuery.mock.calls.at(-1)?.[1]).toMatchObject({ enabled: false });
  });

  test("selects an uploaded local image when the user has permission", async () => {
    sessionPermissions.current = ["media-upload"];
    const onChange = vi.fn();
    await renderPicker(onChange);

    const upload = container.querySelector<HTMLButtonElement>('[aria-label="iconPicker.uploadImage"]');
    if (!upload) throw new Error("Upload button was not rendered");
    await act(async () => upload.click());

    expect(uploadSelection).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith("/api/user-medias/uploaded");
  });
});
