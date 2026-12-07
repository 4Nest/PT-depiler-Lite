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
import { BrandLogo, Separator } from "~/components/ui";

import type { IRemoteDownloadDialogData } from "./types.ts";
import { mountNyaaInlineButtons } from "./nyaaInline.ts";
import { currentView, type IPtdData, pageType, updatePageType } from "./utils.ts";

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

const TAB_WIDTH = 38;
const TAB_HEIGHT = 44;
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
  return side === "left" ? 0 : Math.max(0, clientWidth - TAB_WIDTH);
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
    }, 240);

    configStore.updateContentScriptPosition(snappedX, clampedY, nextSide, ratio);
  },
});

const wrapperStyle = computed<CSSProperties>(() => {
  if (isDraggingHandle.value) {
    return {
      position: "fixed",
      zIndex: 40,
      left: `${x.value}px`,
      top: `${y.value}px`,
    };
  }
  if (isSnapping.value) {
    return {
      position: "fixed",
      zIndex: 40,
      left: `${x.value}px`,
      top: `${y.value}px`,
      transition: "left 220ms cubic-bezier(0.22, 1, 0.36, 1), top 220ms cubic-bezier(0.22, 1, 0.36, 1)",
    };
  }
  return dockSide.value === "left"
    ? { position: "fixed", zIndex: 40, left: "0px", top: `${y.value}px` }
    : { position: "fixed", zIndex: 40, right: "0px", top: `${y.value}px` };
});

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
      void updatePageType(ptdData);
    }
  }, 90);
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
  }, 240);
}

const openUpward = computed(() => y.value > windowHeight.value / 2);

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
  const { clientWidth, clientHeight } = document.documentElement;
  const nextY = clampY(clientHeight * savedYRatio.value, clientHeight);
  x.value = getSnappedX(dockSide.value, clientWidth);
  y.value = nextY;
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

onMounted(() => {
  const { side, nextX, nextY, ratio } = resolveDockedPosition(configStore.contentScript?.position);
  dockSide.value = side;
  savedYRatio.value = ratio;
  x.value = nextX;
  y.value = nextY;
  window.addEventListener("resize", handleWindowResize);
  document.addEventListener("pointerdown", handleOutsidePointerDown, { passive: true });
});

onUnmounted(() => {
  clearHoverTimers();
  if (snapResetTimer) {
    clearTimeout(snapResetTimer);
    snapResetTimer = null;
  }
  window.removeEventListener("resize", handleWindowResize);
  document.removeEventListener("pointerdown", handleOutsidePointerDown);
});

const isSupportedPage = computed(() => pageType.value === "list" || pageType.value === "detail");

// 立即检测页面类型：仅种子列表页 (list) 与详情页 (detail) 展示悬浮窗，同时提前就绪 siteInstance
void updatePageType(ptdData);

configStore.$onReady(() => {
  openSpeedDial.value = configStore.contentScript?.defaultOpenSpeedDial ?? false;
  void updatePageType(ptdData);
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
    void updatePageType(ptdData);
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
      <!-- 贴边自适应快捷菜单卡片（外层透明 pr-2/pl-2 天然承担悬停热区桥接，不与内层 overflow 冲突） -->
      <Transition
        enter-active-class="transition-[opacity,transform] duration-120 ease-out"
        :enter-from-class="dockSide === 'right' ? 'translate-x-1 opacity-0' : '-translate-x-1 opacity-0'"
        enter-to-class="translate-x-0 opacity-100"
        leave-active-class="transition-[opacity,transform] duration-100 ease-in"
        leave-from-class="translate-x-0 opacity-100"
        :leave-to-class="dockSide === 'right' ? 'translate-x-1 opacity-0' : '-translate-x-1 opacity-0'"
      >
        <div
          v-show="openSpeedDial && !isDraggingHandle"
          :class="
            cn(
              'absolute z-10',
              dockSide === 'right' ? 'right-full pr-2' : 'left-full pl-2',
              openUpward ? 'bottom-0' : 'top-0',
            )
          "
        >
          <div
            class="flex w-54 max-h-[calc(100vh-32px)] max-w-[calc(100vw-56px)] flex-col gap-1 overflow-y-auto rounded-xl border border-zinc-300/90 bg-popover p-1.5 text-popover-foreground backdrop-blur-xl dark:border-white/16 [box-shadow:0_16px_40px_-8px_rgba(15,23,42,0.26),0_4px_14px_-2px_rgba(15,23,42,0.12),0_0_0_1px_rgba(15,23,42,0.04)] dark:[box-shadow:0_18px_42px_-8px_rgba(0,0,0,0.65),0_4px_14px_-2px_rgba(0,0,0,0.4)]"
          >
            <component :is="currentView" :key="pageType" />

            <Separator class="my-1" />

            <!-- 关闭侧边栏：本次关闭 / 此站永久关闭 -->
            <div class="grid grid-cols-2 gap-1">
              <button
                type="button"
                class="flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                @click="dismissOnce"
              >
                <X class="size-3.5 shrink-0" />
                <span class="truncate">{{ t("contentScript.hideOnce") }}</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                @click="dismissForever"
              >
                <EyeOff class="size-3.5 shrink-0" />
                <span class="truncate">{{ t("contentScript.hideForever") }}</span>
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <!-- 边缘吸附矩形触发把手（固定尺寸零抖动，支持上下拖动、跨屏左右贴边吸附与拖放种子链接） -->
      <button
        ref="triggerBtn"
        type="button"
        title="PT-Depiler-Lite"
        :class="
          cn(
            'group relative flex h-11 w-9.5 touch-none items-center justify-center border border-zinc-300/90 bg-card/98 text-foreground backdrop-blur-xl transition-colors duration-150 hover:border-primary/55 focus:outline-none dark:border-white/18 [box-shadow:0_6px_20px_-4px_rgba(15,23,42,0.22),0_2px_6px_-1px_rgba(15,23,42,0.1)] dark:[box-shadow:0_8px_22px_-4px_rgba(0,0,0,0.65),0_2px_6px_-1px_rgba(0,0,0,0.4)]',
            isDraggingHandle
              ? 'cursor-grabbing rounded-xl border-primary/70'
              : dockSide === 'right'
                ? 'cursor-pointer rounded-l-xl rounded-r-none border-r-0'
                : 'cursor-pointer rounded-r-xl rounded-l-none border-l-0',
            openSpeedDial && !isDraggingHandle && 'border-primary',
            isDragging && 'border-primary bg-primary/10 ring-2 ring-primary/30',
          )
        "
        @click="toggleSpeedDial"
        @mouseleave.prevent="isDragging = false"
        @dragleave.prevent="isDragging = false"
        v-on="dropAction"
      >
        <BrandLogo :size="24" :class="cn(isDragging && 'ptd-fab-loading')" />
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
</style>
