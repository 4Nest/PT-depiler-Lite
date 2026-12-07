import { onMessage } from "@/messages.ts";
import { extStorage } from "@/storage.ts";
import { stringifyQuery } from "@ptd/utils/url.ts";
import { getHostFromUrl } from "@ptd/site/utils/html.ts"; // 同 contextMenus：不能用 @ptd/site 主入口，会导致 sw 无法加载
import { siteMetadataIndex } from "@ptd/site/metadataIndex";

let cachedPublicHostMap: Record<string, string> | null = null;

function getPublicSiteHostMap(): Record<string, string> {
  if (cachedPublicHostMap) return cachedPublicHostMap;
  const map: Record<string, string> = {};
  for (const [siteId, entry] of Object.entries(siteMetadataIndex)) {
    if (entry.type !== "public" || entry.isDead || entry.hasUserInputSettingMeta) continue;
    for (const u of [...(entry.urls ?? []), ...(entry.legacyUrls ?? [])]) {
      const host = getHostFromUrl(u);
      if (host) map[host] = siteId;
    }
  }
  cachedPublicHostMap = map;
  return map;
}

export function openOptionsPage(url?: string | { path: string; query?: Record<string, any> }) {
  if (url && typeof url !== "string") {
    url = url.path + (url.query ? "?" + stringifyQuery(url.query) : "");
  }
  url ??= "/";

  chrome.tabs.create({ url: "/src/entries/options/index.html#" + url }).catch();
}

onMessage("openOptionsPage", async ({ data: url }) => {
  openOptionsPage(url);
});

onMessage("downloadFile", async ({ data: downloadOptions }) => {
  return await chrome.downloads.download(downloadOptions);
});

const storageWriteChains = new Map<string, Promise<void>>();

function enqueueStorageWrite(key: string, task: () => Promise<void>): Promise<void> {
  const prev = storageWriteChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  storageWriteChains.set(key, next);
  return next;
}

// @ts-ignore
onMessage("getExtStorage", async ({ data: key }) => {
  return await extStorage.getItem(key);
});

onMessage("setExtStorage", async ({ data: { key, value } }) => {
  await enqueueStorageWrite(String(key), async () => {
    await extStorage.setItem(key, value);
  });
});

onMessage("patchExtStorage", async ({ data: { key, path, value } }) => {
  await enqueueStorageWrite(String(key), async () => {
    if (!Array.isArray(path) || path.length === 0) return;
    const raw = (await extStorage.getItem(key)) ?? {};
    const root: Record<string, any> =
      raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, any>) } : {};
    let cursor: Record<string, any> = root;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      const next = cursor[seg];
      cursor[seg] = next && typeof next === "object" && !Array.isArray(next) ? { ...next } : {};
      cursor = cursor[seg];
    }
    cursor[path[path.length - 1]] = value;
    await extStorage.setItem(key, root as any);
  });
});

/**
 * content-script 引导唯一的站点判断：当前 URL 是不是已添加的站点，以及该站点是否允许注入。
 *
 * 以前这一步是让页面自己 `getExtStorage("metadata")` —— 整份 metadata store
 * （sites + solutions + snapshots + siteNameMap + siteHostMap + lastUserInfo）会被结构化克隆到
 * 每个标签页的页面上下文里，而实际只用到 `siteHostMap[host]` 一项；`allowExceptionSites` 的排除逻辑
 * 也随之搬到 SW 侧，页面只拿一个小对象。
 */
onMessage("matchSitePage", async ({ data: url }) => {
  const metadataStore = (await extStorage.getItem("metadata"))! ?? {};
  const host = getHostFromUrl(url);
  const siteId = metadataStore?.siteHostMap?.[host] ?? getPublicSiteHostMap()[host];
  if (!siteId) {
    return null;
  }

  const configStore = (await extStorage.getItem("config"))! ?? {};
  const normalizedHost = host.toLowerCase();
  const disabledHosts = (configStore?.contentScript?.disabledHosts ?? []).map((h) => h.toLowerCase());
  const allowContentScript =
    !disabledHosts.includes(normalizedHost) &&
    !(
      configStore?.contentScript?.allowExceptionSites === true &&
      metadataStore?.sites?.[siteId]?.allowContentScript === false
    );

  return { siteId, allowContentScript };
});
