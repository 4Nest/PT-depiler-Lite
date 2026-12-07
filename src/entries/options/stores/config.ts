/**
 * 所有和 ui 相关的选项均在本 store 管理
 */
import { defineStore } from "pinia";
import { has, unset } from "es-toolkit/compat";
import { usePreferredDark } from "@vueuse/core";

import type { IConfigPiniaStorageSchema, supportThemeType } from "@/shared/types.ts";

import { useMetadataStore } from "./metadata.ts";

const deprecatedConfigKeys = [
  "myDataTableControl.tableFontSize", // v0.0.4.961 废弃
  "myDataTableControl.joinTimeWeekOnly", // 已废弃，使用 joinTimeFormat 替代
  "myDataTableControl.limitLevelNameTdWidth", // 已废弃，由 tableColumnFit 替代
  "searchEntifyControl.limitTorrentTitleTdWidth", // 已废弃，由 tableColumnFit 替代
];

export const defaultTimelineBackgroundColor = "#0B1120";
export const defaultTimelineUserNameColor = "#60A5FA";
export const defaultTimelineTextColor = "#F8FAFC";

export const useConfigStore = defineStore("config", {
  persistWebExt: {
    afterRestore: (context) => {
      // 清理已废弃的配置项
      const state = context.store.$state as any;
      let needsSave = false;

      // 清理已废弃的配置项
      for (const key of deprecatedConfigKeys) {
        if (has(state, key)) {
          unset(state, key);
          needsSave = true;
        }
      }

      // 优惠信息展示形式只允许 tags / factor / both（防止旧版本/手工改动写入非法值）
      const promotionDisplay = state.searchEntifyControl?.promotionDisplay;
      if (promotionDisplay !== undefined && !["tags", "factor", "both", "none"].includes(promotionDisplay)) {
        state.searchEntifyControl.promotionDisplay = "tags";
        needsSave = true;
      }

      if (needsSave) {
        context.store.$save();
      }
    },
  },
  state: (): IConfigPiniaStorageSchema => ({
    version: "",
    lang: "zh_CN",
    theme: "light",
    isNavBarOpen: true,
    autoToggleNavBarOnDisplayChange: true,

    ignoreWrongPixelRatio: false,
    showReleaseNoteOnVersionChange: true,

    saveTableBehavior: true,
    enableTableMultiSort: false,
    tableActionColumnPosition: "end",
    tableActionColumnFixed: false,
    tableColumnFit: false,

    contentScript: {
      enabled: true,
      allowExceptionSites: false,
      disabledHosts: [],

      position: { x: 0, y: 0, side: "right", yRatio: 0.52 },

      applyTheme: false,
      defaultOpenSpeedDial: false,
      fadeEnterStyle: false,

      doubleConfirmAction: true,
      dragLinkOnSpeedDial: true,
    },

    tableBehavior: {
      MyData: {
        itemsPerPage: 20,
        columns: [
          "siteUserConfig.sortIndex",
          "name",
          "levelName",
          "uploaded",
          "ratio",
          "uploads",
          "seeding",
          "seedingSize",
          "bonus",
          "joinTime",
          "updateAt",
          "action",
        ],
        sortBy: [{ key: "siteUserConfig.sortIndex", order: "desc" }],
      },
      SearchEntity: {
        itemsPerPage: 50,
        columns: ["site", "title", "category", "size", "seeders", "leechers", "completed", "time", "action"],
        sortBy: [{ key: "time", order: "desc" }],
      },
      SetDownloader: {
        itemsPerPage: 10,
        sortBy: [{ key: "enabled", order: "desc" }],
      },
      SetSearchSolution: {
        itemsPerPage: 10,
      },
      SetSite: {
        itemsPerPage: -1,
        sortBy: [{ key: "userConfig.sortIndex", order: "desc" }],
      },
    },

    userName: "",

    myDataTableControl: {
      showSiteName: true,
      showUnreadMessage: true,
      showUserName: true,
      normalizeLevelName: true,
      showLevelRequirement: true,
      onlyShowUserLevelRequirement: true,
      showNextLevelInTable: false,
      showNextLevelInDialog: true,
      showHnR: true,
      showSeedingBonus: true,
      //joinTimeWeekOnly: false,
      joinTimeFormat: "added",
      updateAtFormatAsAlive: false,
      showIntervalAsDate: false,
      simplifyBonusNumbers: false,
      showBonusNeededInterval: true,
      privacyBlur: false,
    },

    userDataTimelineControl: {
      title: "",
      showField: {
        uploads: true,
        uploaded: true,
        downloaded: true,
        seeding: true,
        seedingSize: true,
        bonus: true,
        bonusPerHour: true,
        ratio: true,
      },
      showPerSiteField: {
        siteName: false,
        name: true,
        level: true,
        uid: true,
      },
      showTop: true,
      showTimeline: true,
      backgroundColor: defaultTimelineBackgroundColor,
      userNameColor: defaultTimelineUserNameColor,
      textColor: defaultTimelineTextColor,
      dateFormat: "time_added",
      faviconBlue: 3,
      selectedSites: [],
    },

    userStatisticControl: {
      showControlPanel: true,
      showChart: {
        totalSiteBase: true,
        totalSiteSeeding: true,
        perSiteKuploaded: true,
        perSiteKuploadedIncr: true,
        perSiteKdownloaded: true,
        perSiteKdownloadedIncr: true,
        perSiteKseeding: true,
        perSiteKseedingIncr: true,
        perSiteKseedingSize: true,
        perSiteKseedingSizeIncr: true,
        perSiteKbonus: true,
        perSiteKbonusIncr: true,
        perSiteKseedingBonus: false,
        perSiteKseedingBonusIncr: false,
      },
      dateRange: 30,
      hidePerSitePrecentThreshold: 1,
      selectedSites: [],
    },

    searchEntifyControl: {
      showSiteName: true,
      showTorrentTag: true,
      promotionDisplay: "tags",
      showTorrentSubtitle: true,
      showTorrentCover: false,
      uploadAtFormatAsAlive: false,
      highlightSameSizeTorrent: false,
      maxTagCountBeforeGroup: 0,
      hiddenTagNames: [],
    },

    userInfo: {
      queueConcurrency: 5,
      autoReflush: {
        enabled: true,
        interval: 3, // hours
        afterTime: "00:00",
        retry: {
          max: 3,
          interval: 5, // minutes
        },
      },
      alwaysPickLastUserInfo: true,
      showDeadSiteInOverview: false,
      showPassedSiteInOverview: false,
    },

    download: {
      allowDownloaderFilterForSite: false,
      saveLastDownloader: false,
      allowDirectSendToClient: false,
      localDownloadMethod: "browser",
      ignoreSiteDownloadIntervalWhenLocalDownload: true,
      useQuickSendToClient: true,
      quickSendTags: {},
    },

    searchEntity: {
      queueConcurrency: 8,

      allowSingleSiteSearch: false,
      treatTTQueryAsImdbSearch: true,

      saveLastFilter: true,
      forceImdbIdMatchFilter: true,
      autoDetectOfficialGroupFromTitle: false,

      quickSiteFilter: true,
    },

    backup: {
      encryptionKey: "",
      enabledAutoBackup: false,
    },

    autoExtendCookies: {
      enabled: false,
      triggerThreshold: 2,
      extensionDuration: 3,
    },

    moviePilot: {
      enabled: false,
      url: "",
      apiKey: "",
      themeMode: "auto",
      defaultDownloader: "",
      defaultSavePath: "",
      showSpecs: true,
      subAutoFillSpecs: false,
      debug: false,
    },
  }),
  getters: {
    uiTheme(): Exclude<supportThemeType, "auto"> {
      if (this.theme === "auto") {
        const preferDark = usePreferredDark();
        return preferDark.value ? "dark" : "light";
      }
      return this.theme;
    },

    isLightUiTheme(): boolean {
      return this.uiTheme === "light";
    },

    getUserName(): string {
      if (this.userName === "") {
        return this.getUserNames.perfName;
      } else {
        return this.userName;
      }
    },

    getUserNames(state) {
      const metadataStore = useMetadataStore();

      const userNames = {
        perfName: "",
        names: {} as Record<string, number>,
      };

      const allNames = Object.values(metadataStore.lastUserInfo)
        .map((userInfo) => userInfo.name)
        .filter(Boolean) as string[];

      for (const name of allNames) {
        if (!userNames.names[name]) {
          userNames.names[name] = 0;
        }
        userNames.names[name]++;

        if (name !== userNames.perfName && userNames.names[name] > (userNames.names[userNames.perfName] ?? 0)) {
          userNames.perfName = name;
        }
      }

      return userNames;
    },
  },
  actions: {
    updateTableBehavior(table: string, key: string, data: any) {
      // @ts-ignore
      this.tableBehavior[table][key] = data;
      if (this.saveTableBehavior) {
        this.$save();
      }
    },

    updateContentScriptPosition(x: number, y: number, side?: "left" | "right", yRatio?: number) {
      this.contentScript.position = {
        ...this.contentScript.position,
        x,
        y,
        ...(side ? { side } : {}),
        ...(typeof yRatio === "number" ? { yRatio } : {}),
      };
      this.$save();
    },

    async disableContentScriptHost(host: string) {
      const normalized = host.trim().toLowerCase();
      if (!normalized) return;
      const list = (this.contentScript.disabledHosts ?? []).map((h) => h.toLowerCase());
      if (!list.includes(normalized)) {
        this.contentScript.disabledHosts = [...list, normalized];
        await this.$save(undefined, { immediate: true });
      }
    },

    async enableContentScriptHost(host: string) {
      const normalized = host.trim().toLowerCase();
      if (!normalized) return;
      const list = this.contentScript.disabledHosts ?? [];
      const next = list.filter((h) => h.toLowerCase() !== normalized);
      if (next.length !== list.length) {
        this.contentScript.disabledHosts = next;
        await this.$save(undefined, { immediate: true });
      }
    },
  },
});
