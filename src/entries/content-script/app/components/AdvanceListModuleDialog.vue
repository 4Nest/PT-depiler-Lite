<script setup lang="ts">
import { ref, computed, inject, nextTick, useTemplateRef, type CSSProperties } from "vue";
import { useI18n } from "vue-i18n";
import {
  cleanSubTitleTagPrefixes,
  ETorrentStatus,
  isPromotionTagName,
  type ITorrent,
  type ITorrentTag,
} from "@ptd/site";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  Inbox,
  ListChecks,
  Loader2,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-vue-next";

import { formatDate, formatSize } from "@/options/utils.ts";
import { sendMessage } from "@/messages.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { cn } from "~/lib/utils";
import { Button, Checkbox, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui";

import type { IRemoteDownloadDialogData } from "../types.ts";

const { t } = useI18n();
const showDialog = defineModel<boolean>({ default: false });

const { torrentItems } = defineProps<{
  torrentItems: ITorrent[];
}>();

const runtimeStore = useRuntimeStore();
const metadataStore = useMetadataStore();
const searchInputRef = useTemplateRef<HTMLInputElement>("searchInputRef");

type SortKey = "title" | "size" | "seeders" | "time";
type SortOrder = "asc" | "desc";

const searchQuery = ref<string>("");
const filterAlive = ref<boolean>(false);
const filterUncollected = ref<boolean>(false);
const filterFree = ref<boolean>(false);
const sortState = ref<{ key: SortKey; order: SortOrder } | null>(null);

const hasActiveFilter = computed(
  () => filterAlive.value || filterUncollected.value || filterFree.value || searchQuery.value.trim().length > 0,
);

// 统计单一作品共享外链，仅在顶栏展示一次，避免每行重复刷屏
const sharedImdbId = computed<string>(() => {
  const ids = new Set(torrentItems.map((x) => x.ext_imdb).filter(Boolean) as string[]);
  return ids.size === 1 ? [...ids][0] : "";
});

const sharedDoubanId = computed<string>(() => {
  const ids = new Set(
    torrentItems
      .map((x) => x.ext_douban)
      .filter(Boolean)
      .map(String),
  );
  return ids.size === 1 ? [...ids][0] : "";
});

// 仅当列表中存在多个不同分类时才在行内展示分类标签，避免同作品页 12 行重复贴“电影”
const hasMultipleCategories = computed<boolean>(() => {
  const cats = new Set(torrentItems.map((x) => String(x.category ?? "").trim()).filter(Boolean));
  return cats.size > 1;
});

function isFreeTorrent(item: ITorrent): boolean {
  return item.downloadVolumeFactor === 0 || (item.tags ?? []).some((tag) => /free/i.test(tag.name));
}

function isUncollectedTorrent(item: ITorrent): boolean {
  return ![ETorrentStatus.seeding, ETorrentStatus.downloading, ETorrentStatus.completed].includes(
    item.status ?? ETorrentStatus.unknown,
  );
}

const aliveCount = computed(() => torrentItems.filter((item) => (item.seeders ?? 0) > 0).length);
const uncollectedCount = computed(() => torrentItems.filter(isUncollectedTorrent).length);
const freeCount = computed(() => torrentItems.filter(isFreeTorrent).length);

const filteredTorrents = computed<ITorrent[]>(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return torrentItems.filter((item) => {
    if (filterAlive.value && (item.seeders ?? 0) <= 0) return false;
    if (filterUncollected.value && !isUncollectedTorrent(item)) return false;
    if (filterFree.value && !isFreeTorrent(item)) return false;

    if (tokens.length > 0) {
      const tagText = (item.tags ?? []).map((tag) => tag.name).join(" ");
      const haystack = `${item.title ?? ""} ${item.subTitle ?? ""} ${item.category ?? ""} ${tagText}`.toLowerCase();
      if (!tokens.every((tok) => haystack.includes(tok))) return false;
    }
    return true;
  });
});

const visibleTorrents = computed<ITorrent[]>(() => {
  const list = filteredTorrents.value;
  if (!sortState.value) return list;
  const { key, order } = sortState.value;
  const factor = order === "asc" ? 1 : -1;

  return [...list].sort((a, b) => {
    if (key === "title") {
      return (
        String(a.title ?? "").localeCompare(String(b.title ?? ""), undefined, {
          numeric: true,
          sensitivity: "base",
        }) * factor
      );
    }
    const va = Number(a[key] ?? 0);
    const vb = Number(b[key] ?? 0);
    return (va - vb) * factor;
  });
});

function toggleSort(key: SortKey) {
  if (!sortState.value || sortState.value.key !== key) {
    sortState.value = { key, order: key === "title" ? "asc" : "desc" };
  } else if (sortState.value.order === "desc") {
    sortState.value = { key, order: "asc" };
  } else {
    sortState.value = null;
  }
}

function resetFilters() {
  searchQuery.value = "";
  filterAlive.value = false;
  filterUncollected.value = false;
  filterFree.value = false;
}

const selectedTorrentIds = ref<ITorrent["id"][]>([]);
const selectedIdSet = computed(() => new Set(selectedTorrentIds.value));
const selectedTorrents = computed(() => torrentItems.filter((x) => selectedIdSet.value.has(x.id)));
const hasSelectedTorrent = computed(() => selectedTorrentIds.value.length > 0);
const selectedTorrentsCount = computed(() => selectedTorrentIds.value.length);
const selectedTorrentsSize = computed(() =>
  selectedTorrents.value.reduce((acc, torrent) => acc + (torrent.size ?? 0), 0),
);

const headerCheckState = computed<boolean | "indeterminate">(() => {
  const visible = visibleTorrents.value;
  if (visible.length === 0) return false;
  let checked = 0;
  for (const item of visible) {
    if (selectedIdSet.value.has(item.id)) checked++;
  }
  if (checked === 0) return false;
  if (checked === visible.length) return true;
  return "indeterminate";
});

function toggleAllVisible(val: boolean | "indeterminate") {
  const visibleIds = visibleTorrents.value.map((x) => x.id);
  const visibleSet = new Set(visibleIds);
  if (val === true) {
    selectedTorrentIds.value = Array.from(new Set([...selectedTorrentIds.value, ...visibleIds]));
  } else {
    selectedTorrentIds.value = selectedTorrentIds.value.filter((id) => !visibleSet.has(id));
  }
}

function toggleRowId(id: ITorrent["id"]) {
  if (selectedIdSet.value.has(id)) {
    selectedTorrentIds.value = selectedTorrentIds.value.filter((x) => x !== id);
  } else {
    selectedTorrentIds.value = [...selectedTorrentIds.value, id];
  }
}

function handleRowClick(item: ITorrent, e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.closest("a, button, input, label, [role='checkbox']")) return;
  toggleRowId(item.id);
}

function handleSelectFilteredOnly() {
  selectedTorrentIds.value = visibleTorrents.value.map((x) => x.id);
}

function handleInvertVisible() {
  const visibleIds = visibleTorrents.value.map((x) => x.id);
  const next = new Set(selectedTorrentIds.value);
  for (const id of visibleIds) {
    if (next.has(id)) next.delete(id);
    else next.add(id);
  }
  selectedTorrentIds.value = Array.from(next);
}

function handleClearSelection() {
  selectedTorrentIds.value = [];
}

function searchSharedExtId(prefix: "imdb" | "douban", id: string) {
  sendMessage("openOptionsPage", {
    path: "/search-entity",
    query: { search: `${prefix}|${id}`, flush: "1" },
  });
}

// 排序标签：优惠标签排最前，其余保持原序（纯只读展示，不带删除按钮）
function getReadonlyTags(item: ITorrent): ITorrentTag[] {
  const tags = item.tags ?? [];
  if (tags.length === 0) return [];
  const promo: ITorrentTag[] = [];
  const rest: ITorrentTag[] = [];
  for (const tag of tags) {
    if (isPromotionTagName(tag.name)) promo.push(tag);
    else rest.push(tag);
  }
  return [...promo, ...rest];
}

function getTagStyle(tag: ITorrentTag): { className: string; style?: CSSProperties } {
  const lower = tag.name.toLowerCase();
  if (lower === "2xfree") {
    return {
      className:
        "bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/30 font-semibold",
    };
  }
  if (lower === "free") {
    return {
      className:
        "bg-sky-500/12 text-sky-700 border-sky-500/25 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/30 font-semibold",
    };
  }
  if (lower === "50%" || lower === "70%" || lower === "75%") {
    return {
      className:
        "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30 font-semibold",
    };
  }
  if (lower === "30%" || lower === "25%" || lower === "35%" || lower === "2x50%") {
    return {
      className:
        "bg-violet-500/12 text-violet-700 border-violet-500/25 dark:bg-violet-400/15 dark:text-violet-300 dark:border-violet-400/30 font-semibold",
    };
  }
  if (lower === "h&r" || lower === "hnr") {
    return {
      className:
        "bg-rose-500/12 text-rose-700 border-rose-500/25 dark:bg-rose-400/15 dark:text-rose-300 dark:border-rose-400/30 font-semibold",
    };
  }
  if (tag.name === "官方") {
    return {
      className:
        "bg-blue-500/10 text-blue-700 border-blue-500/25 dark:bg-blue-400/14 dark:text-blue-300 dark:border-blue-400/25 font-medium",
    };
  }
  if (isPromotionTagName(tag.name)) {
    return { className: "bg-info/12 text-info border-info/25 font-semibold" };
  }
  return {
    className: "bg-muted/80 text-muted-foreground border-border/70 font-medium",
  };
}

function getCleanSubtitle(item: ITorrent): string {
  if (!item.subTitle) return "";
  const sub = cleanSubTitleTagPrefixes(String(item.subTitle), item.tags);
  const title = String(item.title ?? "").trim();
  return sub && sub !== title ? sub : "";
}

function formatCompactDate(ts?: number): string {
  if (!ts) return "—";
  const full = formatDate(ts);
  // 2026-12-28 22:49:38 -> 2026-12-28 22:49（去掉秒数，更清爽；悬停看完整时间）
  return full.length >= 16 ? full.slice(0, 16) : full;
}

const localDownloadMultiStatus = ref<boolean>(false);
async function handleLocalDownloadMulti() {
  localDownloadMultiStatus.value = true;
  try {
    for (const torrent of selectedTorrents.value) {
      await sendMessage("downloadTorrent", { torrent, downloaderId: "local" });
    }
  } finally {
    localDownloadMultiStatus.value = false;
  }
}

const linkCopyMultiStatus = ref<boolean>(false);
async function handleLinkCopyMulti() {
  linkCopyMultiStatus.value = true;
  const downloadUrls = [] as string[];

  try {
    for (const torrent of selectedTorrents.value) {
      const downloadUrl = await sendMessage("getTorrentDownloadLink", torrent);
      downloadUrls.push(downloadUrl);
    }

    await navigator.clipboard.writeText(downloadUrls.join("\n").trim());
    runtimeStore.showSnackbar(t("contentScript.copyLinkSuccess"), { color: "success" });
  } catch {
    runtimeStore.showSnackbar(t("contentScript.copyLinkFailed"), { color: "error" });
  } finally {
    linkCopyMultiStatus.value = false;
  }
}

const remoteDownloadDialogData = inject<IRemoteDownloadDialogData>("remoteDownloadDialogData")!;

function handleRemoteDownloadMulti(isDefaultSend = false) {
  remoteDownloadDialogData.torrents = selectedTorrents.value;
  remoteDownloadDialogData.isDefaultSend = isDefaultSend;
  remoteDownloadDialogData.show = true;
}

function enterDialog() {
  resetFilters();
  sortState.value = null;
  selectedTorrentIds.value = torrentItems.map((x) => x.id);
  void nextTick(() => {
    searchInputRef.value?.focus({ preventScroll: true });
  });
}
</script>

<template>
  <Dialog v-model="showDialog" @after-open="enterDialog">
    <DialogContent class="h-[min(82vh,760px)] max-w-5xl">
      <!-- 顶栏：标题 + 数量徽章 + 单一共享外链 -->
      <DialogHeader class="flex-row flex-wrap items-center justify-between gap-2 border-b-0 pb-2">
        <DialogTitle class="flex min-w-0 items-center gap-2">
          <ListChecks class="size-4 shrink-0 text-primary" />
          <span class="truncate">{{ t("contentScript.advanceList") }}</span>
          <span
            class="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground tabular-nums"
          >
            {{ hasActiveFilter ? `${visibleTorrents.length} / ${torrentItems.length}` : torrentItems.length }}
          </span>
        </DialogTitle>

        <div v-if="sharedImdbId || sharedDoubanId" class="flex items-center gap-1.5">
          <button
            v-if="sharedImdbId"
            type="button"
            class="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:hover:text-amber-300 tabular-nums"
            @click="searchSharedExtId('imdb', sharedImdbId)"
          >
            <Search class="size-2.5 opacity-65" />
            <span>IMDb {{ sharedImdbId }}</span>
          </button>
          <button
            v-if="sharedDoubanId"
            type="button"
            class="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:hover:text-emerald-300 tabular-nums"
            @click="searchSharedExtId('douban', sharedDoubanId)"
          >
            <Search class="size-2.5 opacity-65" />
            <span>Douban {{ sharedDoubanId }}</span>
          </button>
        </div>
      </DialogHeader>

      <!-- 组合过滤与即时搜索条（过滤视图与勾选状态解耦，可叠加筛选） -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 pb-3 pt-0.5 sm:px-5">
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            :aria-pressed="filterAlive"
            :class="
              cn(
                'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-[0.98]',
                filterAlive
                  ? 'border-primary/45 bg-primary/10 text-primary'
                  : 'border-border/70 bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )
            "
            @click="filterAlive = !filterAlive"
          >
            <span>{{ t("contentScript.AdvanceListModuleDialog.filterAlive") }}</span>
            <span class="text-[11px] opacity-70 tabular-nums">{{ aliveCount }}</span>
          </button>

          <button
            type="button"
            :aria-pressed="filterUncollected"
            :class="
              cn(
                'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-[0.98]',
                filterUncollected
                  ? 'border-primary/45 bg-primary/10 text-primary'
                  : 'border-border/70 bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )
            "
            @click="filterUncollected = !filterUncollected"
          >
            <span>{{ t("contentScript.AdvanceListModuleDialog.filterUncollected") }}</span>
            <span class="text-[11px] opacity-70 tabular-nums">{{ uncollectedCount }}</span>
          </button>

          <button
            v-if="freeCount > 0"
            type="button"
            :aria-pressed="filterFree"
            :class="
              cn(
                'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-[0.98]',
                filterFree
                  ? 'border-sky-500/45 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                  : 'border-border/70 bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )
            "
            @click="filterFree = !filterFree"
          >
            <Sparkles class="size-3" />
            <span>{{ t("contentScript.AdvanceListModuleDialog.filterFree") }}</span>
            <span class="text-[11px] opacity-70 tabular-nums">{{ freeCount }}</span>
          </button>

          <button
            v-if="hasActiveFilter"
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            @click="resetFilters"
          >
            <RotateCcw class="size-3" />
            <span>{{ t("contentScript.AdvanceListModuleDialog.clearFilters") }}</span>
          </button>
        </div>

        <div
          class="flex h-7.5 w-full items-center gap-1.5 rounded-lg border border-transparent bg-muted/55 px-2.5 transition-colors focus-within:border-ring/70 focus-within:bg-background focus-within:ring-2 focus-within:ring-ring/20 sm:w-64"
        >
          <Search class="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref="searchInputRef"
            v-model="searchQuery"
            type="text"
            :placeholder="t('contentScript.AdvanceListModuleDialog.searchPlaceholder')"
            class="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            @click="searchQuery = ''"
          >
            <X class="size-3" />
          </button>
        </div>
      </div>

      <!-- 主列表区域：吸顶极简排序表头 + 定制高密度只读标签行 -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- 吸顶列头 -->
        <div
          class="grid shrink-0 grid-cols-[28px_minmax(0,1fr)_84px_124px_118px] items-center gap-3 border-b border-border/65 bg-card px-4 py-2 text-[11.5px] font-medium text-muted-foreground/85 select-none sm:px-5 max-[720px]:grid-cols-[28px_minmax(0,1fr)_84px]"
        >
          <div class="flex items-center justify-center">
            <Checkbox
              :model-value="headerCheckState"
              :disabled="visibleTorrents.length === 0"
              @update:model-value="toggleAllVisible"
            />
          </div>

          <button
            type="button"
            class="group/col inline-flex items-center gap-1 text-left transition-colors hover:text-foreground"
            @click="toggleSort('title')"
          >
            <span>{{ t("SearchEntity.index.table.title") }}</span>
            <ArrowUp v-if="sortState?.key === 'title' && sortState.order === 'asc'" class="size-3 text-primary" />
            <ArrowDown v-else-if="sortState?.key === 'title'" class="size-3 text-primary" />
            <ArrowUpDown v-else class="size-3 opacity-0 transition-opacity group-hover/col:opacity-45" />
          </button>

          <button
            type="button"
            class="group/col inline-flex items-center justify-end gap-1 transition-colors hover:text-foreground"
            @click="toggleSort('size')"
          >
            <span>{{ t("SearchEntity.index.table.size") }}</span>
            <ArrowUp v-if="sortState?.key === 'size' && sortState.order === 'asc'" class="size-3 text-primary" />
            <ArrowDown v-else-if="sortState?.key === 'size'" class="size-3 text-primary" />
            <ArrowUpDown v-else class="size-3 opacity-0 transition-opacity group-hover/col:opacity-45" />
          </button>

          <button
            type="button"
            class="group/col inline-flex items-center justify-end gap-1 transition-colors hover:text-foreground max-[720px]:hidden"
            @click="toggleSort('seeders')"
          >
            <span>{{ t("contentScript.AdvanceListModuleDialog.peers") }}</span>
            <ArrowUp v-if="sortState?.key === 'seeders' && sortState.order === 'asc'" class="size-3 text-primary" />
            <ArrowDown v-else-if="sortState?.key === 'seeders'" class="size-3 text-primary" />
            <ArrowUpDown v-else class="size-3 opacity-0 transition-opacity group-hover/col:opacity-45" />
          </button>

          <button
            type="button"
            class="group/col inline-flex items-center justify-end gap-1 transition-colors hover:text-foreground max-[720px]:hidden"
            @click="toggleSort('time')"
          >
            <span>{{ t("contentScript.AdvanceListModuleDialog.publishTime") }}</span>
            <ArrowUp v-if="sortState?.key === 'time' && sortState.order === 'asc'" class="size-3 text-primary" />
            <ArrowDown v-else-if="sortState?.key === 'time'" class="size-3 text-primary" />
            <ArrowUpDown v-else class="size-3 opacity-0 transition-opacity group-hover/col:opacity-45" />
          </button>
        </div>

        <!-- 列表滚动体 -->
        <div class="flex-1 overflow-y-auto">
          <div
            v-if="visibleTorrents.length === 0"
            class="flex h-full flex-col items-center justify-center gap-2.5 px-6 py-12 text-center"
          >
            <Inbox class="size-7 text-muted-foreground/45" />
            <p class="text-xs text-muted-foreground">
              {{ t("contentScript.AdvanceListModuleDialog.emptyFiltered") }}
            </p>
            <Button v-if="hasActiveFilter" variant="outline" size="xs" @click="resetFilters">
              <RotateCcw class="size-3" />
              {{ t("contentScript.AdvanceListModuleDialog.clearFilters") }}
            </Button>
          </div>

          <div v-else class="divide-y divide-border/50">
            <div
              v-for="item in visibleTorrents"
              :key="item.id"
              :data-selected="selectedIdSet.has(item.id) ? 'true' : undefined"
              :class="
                cn(
                  'group/row grid cursor-pointer grid-cols-[28px_minmax(0,1fr)_84px_124px_118px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/50 sm:px-5 max-[720px]:grid-cols-[28px_minmax(0,1fr)_84px]',
                  selectedIdSet.has(item.id) &&
                    'bg-primary/[0.025] shadow-[inset_2px_0_0_var(--primary)] hover:bg-accent/60',
                )
              "
              @click="(e) => handleRowClick(item, e)"
            >
              <!-- 勾选框 -->
              <div class="flex items-center justify-center">
                <Checkbox :model-value="selectedIdSet.has(item.id)" @update:model-value="() => toggleRowId(item.id)" />
              </div>

              <!-- 主标题 + 只读微标签 + 单行副标题 -->
              <div class="min-w-0">
                <div class="flex min-w-0 items-center gap-1.5">
                  <a
                    :href="item.url || item.link"
                    :title="String(item.title ?? '')"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    class="min-w-0 truncate text-[13px] font-medium leading-snug text-foreground transition-colors hover:text-primary"
                  >
                    {{ item.title ?? item.url ?? item.link ?? "-" }}
                  </a>
                  <ExternalLink
                    class="size-3 shrink-0 text-muted-foreground/50 opacity-0 transition-opacity group-hover/row:opacity-100"
                  />

                  <span
                    v-if="item.status === ETorrentStatus.seeding"
                    class="inline-flex shrink-0 items-center gap-1 rounded bg-success/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-success"
                  >
                    <span class="size-1.5 rounded-full bg-success" />
                    {{ t("contentScript.AdvanceListModuleDialog.statusSeeding") }}
                  </span>
                  <span
                    v-else-if="item.status === ETorrentStatus.completed"
                    class="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
                  >
                    <Check class="size-2.5" />
                    {{ t("contentScript.AdvanceListModuleDialog.statusCompleted") }}
                  </span>
                  <span
                    v-else-if="item.status === ETorrentStatus.downloading"
                    class="inline-flex shrink-0 items-center gap-1 rounded bg-info/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-info"
                  >
                    {{ t("contentScript.AdvanceListModuleDialog.statusDownloading") }}
                  </span>
                </div>

                <!-- 第二行：紧凑只读微标签 + 副标题（横向流式衔接，无删除按钮、不拉高行高） -->
                <div
                  v-if="hasMultipleCategories || getReadonlyTags(item).length > 0 || getCleanSubtitle(item)"
                  class="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden"
                >
                  <span
                    v-if="hasMultipleCategories && item.category"
                    class="shrink-0 rounded bg-muted/80 px-1.5 py-0.5 text-[10.5px] leading-none text-muted-foreground"
                  >
                    {{ item.category }}
                  </span>

                  <span
                    v-for="tag in getReadonlyTags(item).slice(0, 5)"
                    :key="tag.name"
                    :style="getTagStyle(tag).style"
                    :class="
                      cn(
                        'inline-flex h-[17px] shrink-0 items-center rounded-[4px] border px-1.5 text-[10.5px] leading-none select-none',
                        getTagStyle(tag).className,
                      )
                    "
                  >
                    {{ tag.name }}
                  </span>

                  <span
                    v-if="getCleanSubtitle(item)"
                    :title="getCleanSubtitle(item)"
                    class="min-w-0 truncate text-[11.5px] leading-snug text-muted-foreground/85"
                  >
                    {{ getCleanSubtitle(item) }}
                  </span>
                </div>
              </div>

              <!-- 体积 -->
              <div class="text-right text-xs font-medium text-foreground tabular-nums">
                {{ formatSize(item.size ?? 0) }}
              </div>

              <!-- 做种 / 下载 / 完成紧凑活跃指标 -->
              <div class="flex items-center justify-end gap-2 text-xs tabular-nums max-[720px]:hidden">
                <span
                  :title="t('SearchEntity.index.table.seeders')"
                  :class="cn('font-medium', (item.seeders ?? 0) > 0 ? 'text-success' : 'text-muted-foreground/60')"
                >
                  ↑{{ item.seeders ?? 0 }}
                </span>
                <span :title="t('SearchEntity.index.table.leechers')" class="text-muted-foreground/80">
                  ↓{{ item.leechers ?? 0 }}
                </span>
                <span :title="t('SearchEntity.index.table.completed')" class="text-muted-foreground/60">
                  ✓{{ item.completed ?? 0 }}
                </span>
              </div>

              <!-- 发布时间 -->
              <div
                :title="item.time ? formatDate(item.time) : ''"
                class="text-right text-[11.5px] text-muted-foreground/85 tabular-nums max-[720px]:hidden"
              >
                {{ formatCompactDate(item.time) }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 底部 Docked Action Bar：单一汇总 + 轻量勾选工具 + 明确操作层级 -->
      <DialogFooter class="flex-wrap gap-y-2 sm:justify-between">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="font-medium text-foreground tabular-nums">
            {{
              t("contentScript.AdvanceListModuleDialog.selectedCountSummary", [
                selectedTorrentsCount,
                torrentItems.length,
                formatSize(selectedTorrentsSize),
              ])
            }}
          </span>

          <div class="flex items-center gap-1 text-muted-foreground">
            <button
              v-if="hasActiveFilter && visibleTorrents.length > 0"
              type="button"
              class="rounded px-1.5 py-0.5 text-[11.5px] text-primary transition-colors hover:bg-primary/10"
              @click="handleSelectFilteredOnly"
            >
              {{ t("contentScript.AdvanceListModuleDialog.selectFiltered") }}
            </button>
            <button
              v-if="visibleTorrents.length > 0"
              type="button"
              class="rounded px-1.5 py-0.5 text-[11.5px] transition-colors hover:bg-accent hover:text-foreground"
              @click="handleInvertVisible"
            >
              {{ t("contentScript.AdvanceListModuleDialog.invertSelection") }}
            </button>
            <button
              v-if="hasSelectedTorrent"
              type="button"
              class="rounded px-1.5 py-0.5 text-[11.5px] transition-colors hover:bg-accent hover:text-foreground"
              @click="handleClearSelection"
            >
              {{ t("contentScript.AdvanceListModuleDialog.clearSelection") }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            :disabled="!hasSelectedTorrent || localDownloadMultiStatus"
            @click="handleLocalDownloadMulti"
          >
            <Loader2 v-if="localDownloadMultiStatus" class="size-3.5 animate-spin" />
            <Save v-else class="size-3.5" />
            {{ t("downloaderLabel.localDownload") }}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            :disabled="!hasSelectedTorrent || linkCopyMultiStatus"
            @click="handleLinkCopyMulti"
          >
            <Loader2 v-if="linkCopyMultiStatus" class="size-3.5 animate-spin" />
            <Copy v-else class="size-3.5" />
            {{ t("contentScript.copyLink") }}
          </Button>

          <Button variant="outline" size="sm" :disabled="!hasSelectedTorrent" @click="handleRemoteDownloadMulti()">
            <CloudDownload class="size-3.5" />
            {{ t("contentScript.pushTo") }}
          </Button>

          <Button
            v-if="metadataStore.defaultDownloader?.id"
            size="sm"
            :disabled="!hasSelectedTorrent"
            @click="handleRemoteDownloadMulti(true)"
          >
            <Download class="size-3.5" />
            {{ t("contentScript.pushToDefault") }}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
