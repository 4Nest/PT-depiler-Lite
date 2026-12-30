<script setup lang="ts">
import {
  computed,
  type CSSProperties,
  inject,
  onMounted,
  onUnmounted,
  provide,
  ref,
  shallowReactive,
  useTemplateRef,
  watch,
  withModifiers,
} from "vue";
import { useI18n } from "vue-i18n";
import { useDraggable, useWindowSize } from "@vueuse/core";
import { toast, Toaster } from "vue-sonner";
import { type ITorrent } from "@ptd/site";
import { EyeOff, X } from "lucide-vue-next";

import { useConfigStore } from "@/options/stores/config.ts";
import { cn, providePortalTarget } from "~/lib/utils";
import { BrandLogo, Separator, Tooltip } from "~/components/ui";

import type { IRemoteDownloadDialogData } from "./types.ts";
import { mountNyaaInlineButtons } from "./nyaaInline.ts";
import {
  currentView,
  type IPtdData,
  listTorrentCount,
  pageType,
  refreshListTorrentCount,
  siteInstance,
  updatePageType,
} from "./utils.ts";

import SentToDownloaderDialog from "@/options/components/SentToDownloaderDialog/Index.vue";

const configStore = useConfigStore();
const { t } = useI18n();

const ptdData = inject<IPtdData>("ptd_data", {});
const portalEl = inject<HTMLElement | string>("ptd_portal", "body");
const themeTargets = inject<HTMLElement[]>("ptd_theme_targets", []);

providePortalTarget(portalEl);

const effectiveTheme = computed<"light" | "dark">(() =>
  configStore.contentScript?.applyTheme ? configStore.uiTheme : "light",
);

watch(
  effectiveTheme,
  (theme) => {
    const isDark = theme === "dark";
    for (const target of themeTargets) {
      target.classList?.toggle("dark", isDark);
    }
  },
  { immediate: true },
);

const el = useTemplateRef<HTMLElement>("el");
const triggerBtn = useTemplateRef<HTMLElement>("triggerBtn");
provide("app", el);

const TAB_WIDTH = 40;
const TAB_HEIGHT = 40;
const EDGE_MARGIN_X = 12;
const EDGE_MARGIN_Y = 16;
const DEFAULT_Y_RATIO = 0.52;

const { width: windowWidth, height: windowHeight } = useWindowSize();
const dockSide = ref<"left" | "right">("right");
const savedYRatio = ref<number>(DEFAULT_Y_RATIO);
const isDraggingHandle = ref<boolean>(false);
const isSnapping = ref<boolean>(false);
const openSpeedDial = ref<boolean>(false);
const pinnedOpen = ref<boolean>(false);
const dismissedOnce = ref<boolean>(false);

const currentHost = window.location.hostname.toLowerCase();
const isCurrentHostDisabled = computed(() =>
  (configStore.contentScript?.disabledHosts ?? []).some((h) => h.toLowerCase() === currentHost),
);
const isHiddenOnPage = computed(() => dismissedOnce.value || isCurrentHostDisabled.value);

let startPointer = { x: 0, y: 0 };
let startElementPos = { x: 0, y: 0 };
let movedDuringDrag = false;
let isPointerDown = false;
let hoverOpenTimer: ReturnType<typeof setTimeout> | null = null;
let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null;
let snapResetTimer: ReturnType<typeof setTimeout> | null = null;
let hoverOpenedAt = 0;

function clearHoverTimers() {
  if (hoverOpenTimer) {
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = null;
  }
  if (hoverCloseTimer) {
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = null;
  }
}

function clampY(rawY: number, clientHeight: number): number {
  const maxY = Math.max(EDGE_MARGIN_Y, clientHeight - TAB_HEIGHT - EDGE_MARGIN_Y);
  return Math.round(Math.min(Math.max(EDGE_MARGIN_Y, rawY), maxY));
}

function getSnappedX(side: "left" | "right", clientWidth: number): number {
  return side === "left" ? EDGE_MARGIN_X : Math.max(EDGE_MARGIN_X, clientWidth - TAB_WIDTH - EDGE_MARGIN_X);
}

const { x, y } = useDraggable(el, {
  handle: triggerBtn,
  preventDefault: false,
  initialValue: { x: 0, y: 0 },
  onStart: (_pos, e) => {
    // 统一使用视口 clientX/clientY 计算真实位移，并从当前真实 rect 对齐起点，避免首帧跳动
    const { clientWidth, clientHeight } = document.documentElement;
    if (snapResetTimer) {
      clearTimeout(snapResetTimer);
      snapResetTimer = null;
    }
    isSnapping.value = false;
    const rect = el.value?.getBoundingClientRect();
    x.value = rect ? Math.round(rect.left) : getSnappedX(dockSide.value, clientWidth);
    y.value = rect ? clampY(rect.top, clientHeight) : clampY(y.value, clientHeight);
    isPointerDown = true;
    startPointer = { x: e.clientX, y: e.clientY };
    startElementPos = { x: x.value, y: y.value };
    movedDuringDrag = false;
    clearHoverTimers();
  },
  onMove: (_pos, e) => {
    if (!movedDuringDrag) {
      if (Math.hypot(e.clientX - startPointer.x, e.clientY - startPointer.y) > 6) {
        movedDuringDrag = true;
        isDraggingHandle.value = true;
        if (openSpeedDial.value && !configStore.contentScript?.defaultOpenSpeedDial) {
          pinnedOpen.value = false;
          openSpeedDial.value = false;
        }
      } else {
        // 6px 防手抖死区内钉住位置，保证点击手感稳固
        x.value = startElementPos.x;
        y.value = startElementPos.y;
      }
    }
  },
  onEnd: ({ x: endX, y: endY }) => {
    isPointerDown = false;
    isDraggingHandle.value = false;
    if (!movedDuringDrag) {
      x.value = startElementPos.x;
      y.value = startElementPos.y;
      return;
    }
    const { clientWidth, clientHeight } = document.documentElement;
    const nextSide: "left" | "right" = endX + TAB_WIDTH / 2 < clientWidth / 2 ? "left" : "right";
    const snappedX = getSnappedX(nextSide, clientWidth);
    const clampedY = clampY(endY, clientHeight);
    const ratio = clientHeight > 0 ? Number((clampedY / clientHeight).toFixed(4)) : DEFAULT_Y_RATIO;

    dockSide.value = nextSide;
    savedYRatio.value = ratio;
    isSnapping.value = true;
    x.value = snappedX;
    y.value = clampedY;
    snapResetTimer = setTimeout(() => {
      isSnapping.value = false;
      snapResetTimer = null;
    }, 220);

    configStore.updateContentScriptPosition(snappedX, clampedY, nextSide, ratio);
  },
});

const wrapperStyle = computed<CSSProperties>(() => {
  const base: CSSProperties = {
    position: "fixed",
    zIndex: 40,
    left: "0px",
    top: "0px",
    transform: `translate3d(${Math.round(x.value)}px, ${Math.round(y.value)}px, 0)`,
  };
  if (isDraggingHandle.value) {
    return {
      ...base,
      willChange: "transform",
    };
  }
  if (isSnapping.value) {
    return {
      ...base,
      willChange: "transform",
      transition: "transform 200ms cubic-bezier(0.16, 1, 0.3, 1)",
    };
  }
  return base;
});

function refreshPageContext() {
  void updatePageType(ptdData).then(() => {
    if (pageType.value === "list") {
      void refreshListTorrentCount();
    }
  });
}

function handleWrapperPointerEnter(e: PointerEvent) {
  // 仅桌面鼠标支持悬停自动展开，避免触屏合成事件干扰
  if (e.pointerType !== "mouse" || isPointerDown || movedDuringDrag) return;
  if (hoverCloseTimer) {
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = null;
  }
  if (openSpeedDial.value) return;
  hoverOpenTimer = setTimeout(() => {
    hoverOpenTimer = null;
    if (!isPointerDown && !openSpeedDial.value) {
      openSpeedDial.value = true;
      hoverOpenedAt = Date.now();
      refreshPageContext();
    }
  }, 140);
}

function handleWrapperPointerLeave(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  if (hoverOpenTimer) {
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = null;
  }
  if (!openSpeedDial.value || pinnedOpen.value || configStore.contentScript?.defaultOpenSpeedDial) return;
  hoverCloseTimer = setTimeout(() => {
    hoverCloseTimer = null;
    if (!pinnedOpen.value && !configStore.contentScript?.defaultOpenSpeedDial) {
      openSpeedDial.value = false;
    }
  }, 420);
}

const openUpward = computed(() => y.value > windowHeight.value / 2);

const menuOriginClass = computed(() => {
  if (dockSide.value === "right") {
    return openUpward.value ? "origin-bottom-right" : "origin-top-right";
  }
  return openUpward.value ? "origin-bottom-left" : "origin-top-left";
});

const siteDisplayName = computed(() => siteInstance.value?.metadata?.name || ptdData.siteId || "PTD");

const pageModeBadge = computed(() => {
  if (pageType.value === "list") {
    return listTorrentCount.value !== null
      ? `${t("contentScript.pageList")} · ${listTorrentCount.value}`
      : t("contentScript.pageList");
  }
  if (pageType.value === "detail") {
    return t("contentScript.pageDetail");
  }
  return "";
});

function resolveDockedPosition(pos?: { x?: number; y?: number; side?: "left" | "right"; yRatio?: number }) {
  const { clientWidth, clientHeight } = document.documentElement;
  const rawX = pos?.x ?? 0;
  const rawY = pos?.y ?? 0;
  let side: "left" | "right" = pos?.side === "left" || pos?.side === "right" ? pos.side : "right";
  if (!pos?.side && rawX > 0 && rawX < clientWidth) {
    side = rawX + TAB_WIDTH / 2 < clientWidth / 2 ? "left" : "right";
  }

  let nextY: number;
  if (typeof pos?.yRatio === "number" && pos.yRatio > 0 && pos.yRatio < 1) {
    nextY = clampY(clientHeight * pos.yRatio, clientHeight);
  } else if (rawY > 0 && rawY < clientHeight - TAB_HEIGHT) {
    nextY = clampY(rawY, clientHeight);
  } else {
    nextY = clampY(clientHeight * DEFAULT_Y_RATIO, clientHeight);
  }

  const nextX = getSnappedX(side, clientWidth);
  const ratio = clientHeight > 0 ? Number((nextY / clientHeight).toFixed(4)) : DEFAULT_Y_RATIO;
  return { side, nextX, nextY, ratio };
}

function handleWindowResize() {
  if (isDraggingHandle.value) return;
  const { clientWidth, clientHeight } = document.documentElement;
  const nextY = clampY(clientHeight * savedYRatio.value, clientHeight);
  x.value = getSnappedX(dockSide.value, clientWidth);
  y.value = nextY;
}

function handleEscapeKeydown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (!openSpeedDial.value || remoteDownloadDialogData.show || configStore.contentScript?.defaultOpenSpeedDial) return;
  clearHoverTimers();
  pinnedOpen.value = false;
  openSpeedDial.value = false;
}

function handleOutsidePointerDown(e: PointerEvent) {
  if (!openSpeedDial.value || configStore.contentScript?.defaultOpenSpeedDial) return;
  const root = el.value?.getRootNode();
  const host = root instanceof ShadowRoot ? root.host : null;
  if (host && (e.target === host || host.contains(e.target as Node))) return;
  if (el.value?.contains(e.target as Node)) return;
  clearHoverTimers();
  pinnedOpen.value = false;
  openSpeedDial.value = false;
}

let docResizeObserver: ResizeObserver | null = null;

onMounted(() => {
  const { side, nextX, nextY, ratio } = resolveDockedPosition(configStore.contentScript?.position);
  dockSide.value = side;
  savedYRatio.value = ratio;
  x.value = nextX;
  y.value = nextY;
  window.addEventListener("resize", handleWindowResize);
  document.addEventListener("pointerdown", handleOutsidePointerDown, { passive: true });
  document.addEventListener("keydown", handleEscapeKeydown);
  if (typeof ResizeObserver !== "undefined") {
    docResizeObserver = new ResizeObserver(() => handleWindowResize());
    docResizeObserver.observe(document.documentElement);
  }
});

onUnmounted(() => {
  clearHoverTimers();
  if (snapResetTimer) {
    clearTimeout(snapResetTimer);
    snapResetTimer = null;
  }
  docResizeObserver?.disconnect();
  docResizeObserver = null;
  window.removeEventListener("resize", handleWindowResize);
  document.removeEventListener("pointerdown", handleOutsidePointerDown);
  document.removeEventListener("keydown", handleEscapeKeydown);
});

const isSupportedPage = computed(() => pageType.value === "list" || pageType.value === "detail");

// 立即检测页面类型：仅种子列表页 (list) 与详情页 (detail) 展示悬浮窗，同时提前就绪 siteInstance
void updatePageType(ptdData);

configStore.$onReady(() => {
  openSpeedDial.value = configStore.contentScript?.defaultOpenSpeedDial ?? false;
  refreshPageContext();
  const { side, nextX, nextY, ratio } = resolveDockedPosition(configStore.contentScript?.position);
  dockSide.value = side;
  savedYRatio.value = ratio;
  x.value = nextX;
  y.value = nextY;
});

const remoteDownloadDialogData = shallowReactive<IRemoteDownloadDialogData>({
  show: false,
  torrents: [] as ITorrent[],
  isDefaultSend: false,
});
provide("remoteDownloadDialogData", remoteDownloadDialogData);
watch(
  () => remoteDownloadDialogData.show,
  (show) => {
    if (show && !configStore.contentScript?.defaultOpenSpeedDial) {
      clearHoverTimers();
      pinnedOpen.value = false;
      openSpeedDial.value = false;
    }
  },
);

let cleanupNyaaInline: (() => void) | null = null;
if (ptdData.siteId === "nyaa") {
  onMounted(() => {
    cleanupNyaaInline = mountNyaaInlineButtons(document, remoteDownloadDialogData, () =>
      t("contentScript.pushToDownloader"),
    );
  });
  onUnmounted(() => {
    cleanupNyaaInline?.();
    cleanupNyaaInline = null;
  });
}

const CUSTOM_DRAG_MIME = "text/json+ptd";
const isDragging = ref<boolean>(false);

function fixDraggingLink(link: string): string {
  if (!link.startsWith("http") && !link.startsWith("magnet:")) {
    return new URL(link, window.location.href).href;
  }
  return link;
}

document.addEventListener("dragstart", (e: DragEvent) => {
  const rawTarget = e.target as HTMLElement | null;
  const a = rawTarget?.closest?.("a") as HTMLAnchorElement | null;
  if (!a) return;

  let rawHref = a.getAttribute("href") || a.href || "";
  if (!rawHref || rawHref.startsWith("javascript:")) {
    // 兼容 Audiences 等站点详情页「下载链接」按钮旁隐藏的直链 input#passkeyDlUrl
    const hiddenPasskeyInput = document.querySelector<HTMLInputElement>("input#passkeyDlUrl[value*='download.php']");
    if (a.id === "copyDlLink" && hiddenPasskeyInput?.value) {
      rawHref = hiddenPasskeyInput.value.trim();
    } else {
      return;
    }
  }

  const link = fixDraggingLink(rawHref);
  if (link) {
    const list: ITorrent[] = [
      {
        site: ptdData.siteId || "",
        link,
        title: a.getAttribute("title") || a.innerText || document.title,
        id: getIDFromURL(URL.parse(link, location.href)),
      },
    ];
    e.dataTransfer?.setData(CUSTOM_DRAG_MIME, JSON.stringify(list));
  }
});

const SIMPLE_URL_REGEX = /https?:\/\/[^\s]+/g;

function extractLinksManually(dataTransfer: DataTransfer): string[] {
  if (Array.from(dataTransfer.types).includes("text/uri-list")) {
    const uriList = dataTransfer.getData("text/uri-list");
    if (uriList) {
      return uriList
        .split("\r\n")
        .map((line) => line.trim())
        .filter((uri) => !uri.startsWith("#") && (uri.startsWith("http") || uri.startsWith("magnet:")));
    }
  }
  if (dataTransfer.types.includes("text/html")) {
    const textData = dataTransfer.getData("text/html");
    if (textData) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(textData, "text/html");
      const links = Array.from(doc.querySelectorAll("a[href]")).map((a) => (a as HTMLAnchorElement).href);
      return links.filter((link) => link.startsWith("http") || link.startsWith("magnet:"));
    }
  }
  if (dataTransfer.types.includes("text/plain")) {
    const textData = dataTransfer.getData("text/plain");
    if (textData) {
      return Array.from(
        textData
          .matchAll(SIMPLE_URL_REGEX)
          .map((matched) => matched[0])
          .filter((url) => URL.canParse(url)),
      );
    }
  }
  return [];
}

function getIDFromURL(url?: URL | null): string {
  if (!url) return "";
  for (const i of ["id", "tid", "torrent_id", "torrentId", "hash", "hash_id"]) {
    if (url.searchParams.has(i)) {
      return url.searchParams.get(i) || "";
    }
  }
  if (url.pathname) {
    for (const pathnameMatcher of [/\/(\d+)(?:\/|$)/]) {
      const match = url.pathname.match(pathnameMatcher);
      if (match) {
        return match[1] || "";
      }
    }
  }
  return "";
}

function onDrop(event: DragEvent) {
  const dataTransfer = event.dataTransfer;
  if (!dataTransfer) {
    isDragging.value = false;
    return;
  }
  let torrents: ITorrent[] = [];
  if (Array.from(dataTransfer.types).includes(CUSTOM_DRAG_MIME)) {
    try {
      torrents = JSON.parse(dataTransfer.getData(CUSTOM_DRAG_MIME));
    } catch (error) {
      console.warn("[PTD] Failed to parse dropped data as JSON:", error);
    }
  } else {
    const links = extractLinksManually(dataTransfer);
    for (const link of links) {
      const url = URL.parse(link);
      if (!url || !(url.protocol.startsWith("http") || url.protocol.startsWith("magnet"))) continue;
      torrents.push({ link, title: "", site: ptdData.siteId || "", id: getIDFromURL(url) });
    }
  }
  if (torrents.length > 0) {
    remoteDownloadDialogData.torrents = torrents;
    remoteDownloadDialogData.show = true;
  } else {
    console.warn("[PTD] No valid torrent data found in the dropped content.");
  }
  isDragging.value = false;
}

const dropAction = computed(() => {
  if (ptdData.siteId && (configStore.contentScript?.dragLinkOnSpeedDial ?? true)) {
    return {
      drop: withModifiers((e) => onDrop(e as DragEvent), ["prevent"]),
      dragover: withModifiers(() => (isDragging.value = true), ["prevent"]),
      dragenter: withModifiers(() => (isDragging.value = true), ["prevent"]),
    };
  }
  return {};
});

function toggleSpeedDial() {
  if (movedDuringDrag) {
    movedDuringDrag = false;
    return;
  }
  clearHoverTimers();
  // 若刚刚因鼠标悬停展开（< 400ms），此时用户的下意识点击视为「锁定展开」而非立刻关掉
  if (openSpeedDial.value && !pinnedOpen.value && Date.now() - hoverOpenedAt < 400) {
    pinnedOpen.value = true;
    return;
  }
  const next = !openSpeedDial.value;
  openSpeedDial.value = next;
  pinnedOpen.value = next;
  if (next) {
    refreshPageContext();
  }
}

function dismissOnce() {
  clearHoverTimers();
  pinnedOpen.value = false;
  openSpeedDial.value = false;
  dismissedOnce.value = true;
  toast(t("contentScript.hiddenOnceToast"), {
    duration: 4500,
    action: {
      label: t("contentScript.undo"),
      onClick: () => {
        dismissedOnce.value = false;
      },
    },
  });
}

async function dismissForever() {
  clearHoverTimers();
  pinnedOpen.value = false;
  openSpeedDial.value = false;
  await configStore.disableContentScriptHost(currentHost);
  toast(t("contentScript.hiddenForeverToast", [currentHost]), {
    duration: 5500,
    action: {
      label: t("contentScript.undo"),
      onClick: () => {
        void configStore.enableContentScriptHost(currentHost);
      },
    },
  });
}
</script>

<template>
  <div
    v-show="isSupportedPage && !isHiddenOnPage"
    ref="el"
    :style="wrapperStyle"
    :class="
      cn(
        'select-none transition-opacity duration-200',
        configStore.contentScript.fadeEnterStyle && !openSpeedDial && 'opacity-75 hover:opacity-100',
      )
    "
    @pointerenter="handleWrapperPointerEnter"
    @pointerleave="handleWrapperPointerLeave"
  >
    <div class="relative inline-flex items-center">
      <!-- 悬浮自适应快捷菜单卡片（常驻 GPU 合成层 + 透明热区护城河，支持中途平滑反向打断） -->
      <div
        :aria-hidden="!(openSpeedDial && !isDraggingHandle)"
        :class="
          cn(
            'ptd-menu-shell absolute z-10',
            menuOriginClass,
            dockSide === 'right' ? 'ptd-menu-shell--right right-full' : 'ptd-menu-shell--left left-full',
            openUpward ? '-bottom-2.5' : '-top-2.5',
            openSpeedDial && !isDraggingHandle && 'is-open',
          )
        "
      >
        <div
          class="flex w-56 max-h-[calc(100vh-32px)] max-w-[calc(100vw-72px)] flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground dark:border-white/14 [box-shadow:0_12px_28px_-6px_rgba(15,23,42,0.18),0_2px_8px_-2px_rgba(15,23,42,0.08)] dark:[box-shadow:0_14px_32px_-6px_rgba(0,0,0,0.58),0_2px_10px_-2px_rgba(0,0,0,0.35)]"
        >
          <!-- 极简页眉状态条：站点名 + 页面模式/实时计数 + 轻量隐藏控制 -->
          <div class="flex items-center justify-between gap-1.5 px-1.5 pt-0.5 pb-1">
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="truncate text-[11px] font-semibold tracking-tight text-foreground">
                {{ siteDisplayName }}
              </span>
              <span
                v-if="pageModeBadge"
                class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground tabular-nums"
              >
                {{ pageModeBadge }}
              </span>
            </div>

            <div class="flex shrink-0 items-center gap-0.5">
              <Tooltip :content="t('contentScript.hideOnce')" side="top">
                <button
                  type="button"
                  :aria-label="t('contentScript.hideOnce')"
                  class="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  @click="dismissOnce"
                >
                  <X class="size-3.5" />
                </button>
              </Tooltip>
              <Tooltip :content="t('contentScript.hideForever')" side="top">
                <button
                  type="button"
                  :aria-label="t('contentScript.hideForever')"
                  class="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  @click="dismissForever"
                >
                  <EyeOff class="size-3.5" />
                </button>
              </Tooltip>
            </div>
          </div>

          <Separator class="mb-0.5 opacity-70" />

          <component :is="currentView" :key="pageType" />
        </div>
      </div>

      <!-- 拖拽种子链接悬停提示胶囊 -->
      <Transition
        enter-active-class="transition-[opacity,translate] duration-160 ease-[cubic-bezier(0.16,1,0.3,1)]"
        :enter-from-class="dockSide === 'right' ? 'translate-x-1.5 opacity-0' : '-translate-x-1.5 opacity-0'"
        enter-to-class="translate-x-0 opacity-100"
        leave-active-class="transition-[opacity,translate] duration-120 ease-[cubic-bezier(0.4,0,0.2,1)]"
        leave-from-class="translate-x-0 opacity-100"
        :leave-to-class="dockSide === 'right' ? 'translate-x-1.5 opacity-0' : '-translate-x-1.5 opacity-0'"
      >
        <div
          v-show="isDragging && !openSpeedDial"
          :class="
            cn(
              'pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-primary/40 bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-md',
              dockSide === 'right' ? 'right-full mr-2' : 'left-full ml-2',
            )
          "
        >
          {{ t("contentScript.dropToPush") }}
        </div>
      </Transition>

      <!-- 离边安全距离悬浮触发按钮（z-20 始终高于菜单热区层，距边缘 12px 避让滚动条，无原生 title 黑框遮挡） -->
      <button
        ref="triggerBtn"
        type="button"
        aria-label="PT-Depiler-Lite"
        :class="
          cn(
            'group relative z-20 flex size-10 touch-none items-center justify-center rounded-xl border border-border bg-card text-foreground transition-[color,border-color,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:border-white/16 [box-shadow:0_6px_16px_-4px_rgba(15,23,42,0.16),0_2px_6px_-1px_rgba(15,23,42,0.08)] dark:[box-shadow:0_8px_20px_-4px_rgba(0,0,0,0.55),0_2px_6px_-1px_rgba(0,0,0,0.35)]',
            isDraggingHandle ? 'cursor-grabbing border-primary/70' : 'cursor-pointer',
            openSpeedDial && !isDraggingHandle && 'border-primary/75',
            isDragging && 'border-primary bg-primary/12 ring-2 ring-primary/30',
          )
        "
        @click="toggleSpeedDial"
        @mouseleave.prevent="isDragging = false"
        @dragleave.prevent="isDragging = false"
        v-on="dropAction"
      >
        <BrandLogo :size="22" :class="cn(isDragging && 'ptd-fab-loading')" />
      </button>
    </div>
  </div>

  <Toaster
    :position="windowWidth < 640 ? 'top-center' : 'bottom-right'"
    :theme="effectiveTheme"
    rich-colors
    close-button
    :toast-options="{
      class: 'font-sans text-xs',
    }"
  />

  <SentToDownloaderDialog
    v-model="remoteDownloadDialogData.show"
    :torrent-items="remoteDownloadDialogData.torrents"
    :is-default-send="remoteDownloadDialogData.isDefaultSend"
  />
</template>

<style scoped>
@keyframes onFABLoading {
  100% {
    transform: rotate(360deg);
  }
}

.ptd-fab-loading {
  animation: onFABLoading 1.9s linear infinite running;
}

/* 快捷菜单 GPU 合成过渡 + 四周透明悬停安全热区（防斜向移动或轻微越界触发误关） */
.ptd-menu-shell {
  padding: 10px;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  will-change: opacity, transform;
  transition:
    opacity 180ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 190ms cubic-bezier(0.22, 1, 0.36, 1),
    visibility 0s linear 190ms;
}

.ptd-menu-shell--right {
  padding-right: 10px;
  transform: translate3d(8px, 0, 0) scale(0.985);
}

.ptd-menu-shell--left {
  padding-left: 10px;
  transform: translate3d(-8px, 0, 0) scale(0.985);
}

/* 展开时在把手正上方/正下方延伸隐形斜向热区，彻底消除从把手斜向移入菜单底部按钮时踩空误关 */
.ptd-menu-shell.is-open::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  width: 48px;
}

.ptd-menu-shell--right.is-open::before {
  left: 100%;
}

.ptd-menu-shell--left.is-open::before {
  right: 100%;
}

.ptd-menu-shell.is-open {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate3d(0, 0, 0) scale(1);
  transition:
    opacity 190ms cubic-bezier(0.16, 1, 0.3, 1),
    transform 210ms cubic-bezier(0.16, 1, 0.3, 1),
    visibility 0s linear 0s;
}
</style>
