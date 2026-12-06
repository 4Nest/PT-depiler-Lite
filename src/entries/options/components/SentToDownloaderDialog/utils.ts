import type { ITorrent } from "@ptd/site";
import type { TDownloaderKey } from "@/shared/types/storages/metadata.ts";
import type { CAddTorrentOptions } from "@ptd/downloader";
import { datePathTemplateVars, expandPathTemplate } from "@ptd/downloader/utils/pathTemplate.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { sendMessage } from "@/messages.ts";

export function sendTorrentToDownloader(
  torrentItems: ITorrent[],
  downloaderId: TDownloaderKey,
  addTorrentOptions: CAddTorrentOptions,
): Promise<void> {
  const runtimeStore = useRuntimeStore();
  const metadataStore = useMetadataStore();

  // 预处理自定义输入
  for (const key of ["savePath", "label"] as (keyof typeof addTorrentOptions)[]) {
    if ((addTorrentOptions[key] as string).includes("<...>")) {
      // 此处允许空字符 ""， 但不允许用户取消（即取消动态替换操作则认为取消推送任务）
      const userInput = prompt(`请输入替换 ${key} 中的 <...> 的内容：`);
      if (userInput !== null) {
        // @ts-ignore
        addTorrentOptions[key] = (addTorrentOptions[key] as string).replace("<...>", userInput.trim());
      } else {
        return Promise.reject(`因取消输入 ${key} 中的 <...> 的内容而停止推送`); // 用户取消输入，则跳过该任务
      }
    }
  }

  // 预构造动态替换映射表
  const nowDate = new Date();
  const baseReplaceMap: Record<string, string> = {
    ...datePathTemplateVars(nowDate),
  };

  // 搜索相关动态替换
  if (runtimeStore.search.searchKey !== "") {
    baseReplaceMap["search:keyword"] = runtimeStore.search.searchKey;
  }

  if (runtimeStore.search.searchPlanKey !== "") {
    baseReplaceMap["search:plan"] = metadataStore.getSearchSolutionName(runtimeStore.search.searchPlanKey);
  }

  return new Promise(async (resolve) => {
    const promises = [];

    for (const torrent of torrentItems) {
      const realAddTorrentOptions: Partial<CAddTorrentOptions> = {
        ...addTorrentOptions,
        advanceAddTorrentOptions: { ...(addTorrentOptions.advanceAddTorrentOptions ?? {}) },
      };

      const replaceMap: Record<string, string> = {
        "torrent.title": torrent.title ?? "",
        "torrent.subTitle": torrent.subTitle ?? "",
        "torrent.category": (torrent.category as string) ?? "",
        ...baseReplaceMap,
      };

      if (torrent.site) {
        replaceMap["torrent.site"] = torrent.site;
        replaceMap["torrent.siteName"] = await metadataStore.getSiteName(torrent.site);
      }

      for (const key of ["savePath", "label"] as const) {
        const value = realAddTorrentOptions[key];
        if (value === "") {
          // 空值表示「交给下载器自己决定」，而不是把空字符串当成路径/标签发过去
          delete realAddTorrentOptions[key];
        } else if (value) {
          realAddTorrentOptions[key] = expandPathTemplate(value, replaceMap) ?? value;
        }
      }

      const payload = {
        torrent,
        downloaderId: downloaderId,
        addTorrentOptions: realAddTorrentOptions as CAddTorrentOptions,
      };
      const isStaleChunkErr = (msg?: unknown) =>
        typeof msg === "string" && msg.includes("Failed to fetch dynamically imported module");

      promises.push(
        (async () => {
          let res = await sendMessage("downloadTorrent", payload);
          if (res?.downloadStatus === "failed" && isStaleChunkErr(res.errorMessage)) {
            await sendMessage("resetOffscreen", undefined).catch(() => {});
            res = await sendMessage("downloadTorrent", payload);
          }
          return res;
        })().catch(async (err) => {
          if (isStaleChunkErr(String(err))) {
            try {
              await sendMessage("resetOffscreen", undefined);
              return await sendMessage("downloadTorrent", payload);
            } catch (retryErr) {
              err = retryErr;
            }
          }
          runtimeStore.showSnackbar(`[${torrent.title}] 发送到下载器失败！错误信息： ${err}`, { color: "error" });
          return undefined;
        }),
      );
    }

    Promise.all(promises)
      .then((status) => {
        if (status.length > 0) {
          const pendingCount = status.filter((x) => x?.downloadStatus === "pending").length;
          const failedItems = status.filter((x) => x?.downloadStatus === "failed");
          const failedCount = failedItems.length;
          const firstErr = failedItems.find((x) => x?.errorMessage)?.errorMessage;

          if (failedCount > 0 && failedCount === status.length) {
            runtimeStore.showSnackbar(`推送到下载器失败（${failedCount} 个任务）${firstErr ? `：${firstErr}` : ""}`, {
              color: "error",
            });
          } else {
            const color = failedCount > 0 ? "warning" : "success";
            runtimeStore.showSnackbar(
              `成功发送 ${status.length - failedCount} 个任务到下载器` +
                (pendingCount > 0 ? `（${pendingCount} 个在队列中）` : "") +
                (failedCount > 0 ? `，${failedCount} 个失败${firstErr ? `（${firstErr}）` : ""}` : ""),
              { color },
            );
          }
        } else {
          runtimeStore.showSnackbar("似乎并没有任务发送到下载器", { color: "warning" });
        }
      })
      .catch(() => {
        runtimeStore.showSnackbar("有任务发送到下载器失败，请检查下载器配置与日志", { color: "error" });
      })
      .finally(() => {
        resolve();
      });
  });
}
