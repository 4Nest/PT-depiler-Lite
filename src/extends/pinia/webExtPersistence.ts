/**
 * 自研的 Pinia → `chrome.storage` 持久化插件（`config` / `metadata` 两个 store 用它）。
 *
 * 仓库里同时还在用上游的 `pinia-plugin-state-persistence`（`stores/runtime.ts` 的 sessionStorage）。
 * 两份实现相比：
 *
 * - 我们这份**独有**的是「跨上下文实时同步」—— `chrome.storage.onChanged` → `$patch`，
 *   上游完全没有存储事件处理（options / offscreen / SW 之间共享状态全靠这个）；
 * - 下面这些是照上游补齐、原先缺的：
 *   1. **合并落盘 + 写入串行**：`$save()` 在 1000ms 窗口内只落盘一次（trailing 边缘，写窗口里最后一份状态），
 *      拖拽排序 / 连续切换开关时不会每个 mutation 都写一次 `chrome.storage`；写入本身走一条串行链，
 *      单次 `chrome.storage.set` 慢于窗口时也不会并发乱序（旧状态覆盖新状态）。
 *      全仓 46 处 `$save()` 里有 18 处连 `await` 都没有，`await $save()` 仍保证等本轮真正写完。
 *   2. **恢复完成前不写**：`$save()` 先等 `restorePromise`，否则会把默认状态写回存储、覆盖已存数据。
 *   3. **回声抑制**：写完之后 `storage.onChanged` 会把自己的写入回灌一次；用写入时的序列化结果比对跳过它。
 *      以前的做法是 `removeListener` → 写 → `addListener`：窗口期内到达的外部变更会丢，
 *      而且写失败时监听器**永久丢失**（空 catch），跨 tab 同步从此失效。
 *   4. **恢复期指纹守卫**：异步恢复期间应用可能已经改过状态，这些字段不要用存储里的旧值覆盖。
 *      上游见其 `index.js` 的 `stateBeforeRestore` 比对。
 */
import type { Ref } from "vue";
import { ref, unref } from "vue";
// 这两个都只是类型：标成 `import type`，否则纯 ESM 工具链（Node 的类型擦除、esbuild 单文件转换）
// 会把它当成运行时导入 → "does not provide an export named 'PiniaPluginContext'"
import type { MutationType, PiniaPluginContext } from "pinia";

/** `JSON.stringify` 的安全版本：拿不到指纹（循环引用等）时返回 undefined */
function fingerprint(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export async function persistent<T>(key: string, newValue: T, storage: chrome.storage.AreaName = "local") {
  // JSON 往返是为了深拷贝、去掉 Vue 的响应式包装（chrome.storage 存不了 Proxy）。
  // 这里**不吞错**：失败要抛给调用方（`$save`）记日志，否则就是静默丢数据。
  await chrome.storage[storage].set({ [key]: JSON.parse(JSON.stringify(newValue)) });
}

export interface restoreOptions<T = any> {
  initialValue?: T | Ref<T>;
  storage?: chrome.storage.AreaName;
  writeDefaults?: boolean;
  onError?: null | ((e: any) => void);
}

export async function restore<T>(key: string, options: restoreOptions<T> = {}): Promise<T> {
  const { initialValue, storage = "local", writeDefaults = true, onError = null } = options;

  const rawInit: T = unref(initialValue)!;

  try {
    console.debug("Restoring state for key:", key, "from storage:", storage);
    const { [key]: fromStorage } = await chrome.storage[storage].get(key);
    // ⚠️ 不能用真值判断：`false` / `0` / `""` 都是合法状态，
    // 旧写法 `if (fromStorage)` 会把它们当成「没存过」，然后用默认值覆盖掉
    if (fromStorage !== undefined) {
      return fromStorage as T;
    } else {
      if (writeDefaults && rawInit !== null) {
        await persistent(key, rawInit, storage);
      }
      return rawInit;
    }
  } catch (e) {
    onError?.(e);
    return rawInit;
  }
}

export interface PersistedStateOptions {
  /**
   * Storage key to use.
   * @default $store.id
   */
  key?: string;

  /**
   * Where to store persisted state.
   * @default 'local'
   */
  storageArea?: chrome.storage.AreaName;

  writeDefaultState?: boolean;
  autoSaveType?: boolean | MutationType[];

  /**
   * Hook called before state is hydrated from storage.
   * @default undefined
   */
  beforeRestore?: (context: PiniaPluginContext) => void;

  /**
   * Hook called after state is hydrated from storage.
   * @default undefined
   */
  afterRestore?: (context: PiniaPluginContext) => void;

  onRestoreError?: (e: any) => void;
}

declare module "pinia" {
  export interface DefineStoreOptionsBase<S, Store> {
    /**
     * Persist store in storage.
     */
    persistWebExt?: boolean | PersistedStateOptions;
  }

  export interface PiniaCustomProperties {
    readonly $ready: Ref<boolean>;

    $save(newState?: any, options?: { immediate?: boolean }): Promise<void>;
    $onReady(callback?: () => void): Promise<void>;

    /** 只注销本插件注册的存储监听器（不要覆盖 Pinia 内建的 `$dispose`） */
    $disposeWebExt(): void;
  }
}

export function piniaWebExtPersistencePlugin(context: PiniaPluginContext) {
  const {
    options: { persistWebExt },
    store,
  } = context;

  if (!persistWebExt) {
    return {};
  }

  const {
    key = store.$id,
    storageArea = "local",
    writeDefaultState = true,
    autoSaveType = false,
    beforeRestore = null,
    afterRestore = null,
    onRestoreError = null,
  } = typeof persistWebExt !== "boolean" ? persistWebExt : {};

  const $ready = ref(false);

  /** 最近一次自己写进存储的序列化结果，用于识别 `storage.onChanged` 里自己的回声 */
  let lastWritten: string | undefined;

  /** 与 chrome.storage 最近一次对齐时的顶级字段指纹，用于按脏字段增量合并，避免整份旧快照覆盖其它上下文改动 */
  const syncedFingerprints: Record<string, string | undefined> = {};

  function clonePlain<T>(value: T): T {
    if (value === undefined || value === null || typeof value !== "object") {
      return value;
    }
    return JSON.parse(JSON.stringify(value)) as T;
  }

  function recordSyncedFingerprints(source: Record<string, unknown>) {
    for (const stateKey of Object.keys(source)) {
      syncedFingerprints[stateKey] = fingerprint(source[stateKey]);
    }
  }

  /** 恢复开始时的状态指纹：恢复完成时跳过「等待期间被应用改过」的字段 */
  const fingerprintsBeforeRestore = Object.fromEntries(
    Object.entries(store.$state as Record<string, unknown>).map(([stateKey, value]) => [stateKey, fingerprint(value)]),
  );

  beforeRestore?.(context);
  const restorePromise = restore(key, {
    initialValue: store.$state,
    storage: storageArea,
    writeDefaults: writeDefaultState,
    onError: onRestoreError,
  }).then((value) => {
    const restored: Record<string, unknown> =
      value && typeof value === "object" ? { ...(value as Record<string, unknown>) } : {};
    const applyKeys: string[] = [];
    for (const stateKey of Object.keys(restored)) {
      const changedWhileRestoring =
        stateKey in fingerprintsBeforeRestore &&
        fingerprint((store.$state as Record<string, unknown>)[stateKey]) !== fingerprintsBeforeRestore[stateKey];
      if (changedWhileRestoring) {
        // 应用已在恢复期间改过该字段：保留远端旧指纹以便后续 $save 时识别为脏字段覆盖写入
        syncedFingerprints[stateKey] = fingerprint(restored[stateKey]);
      } else {
        applyKeys.push(stateKey);
      }
    }

    // 用函数式 $patch 精确替换顶级键，避免对象式 $patch 对嵌套字典的键删除不彻底
    if (applyKeys.length > 0) {
      store.$patch((state) => {
        const target = state as Record<string, unknown>;
        for (const stateKey of applyKeys) {
          target[stateKey] = clonePlain(restored[stateKey]);
        }
      });
    }

    for (const stateKey of applyKeys) {
      syncedFingerprints[stateKey] = fingerprint((store.$state as Record<string, unknown>)[stateKey]);
    }
    for (const stateKey of Object.keys(store.$state as Record<string, unknown>)) {
      if (!(stateKey in syncedFingerprints)) {
        syncedFingerprints[stateKey] = fingerprintsBeforeRestore[stateKey];
      }
    }

    $ready.value = true;
    afterRestore?.(context);
  });

  const $onReady = async (callback?: () => void) => {
    if (callback) {
      restorePromise.then(callback);
    }
    return restorePromise;
  };

  /** 落盘间隔：短窗口内合并高频连续操作，同时避免页面快速关闭导致丢写 */
  const SAVE_DELAY_MS = 150;

  /** 窗口内累计的「最新状态」；窗口结束时只取这一份 */
  let pendingState: typeof store.$state | undefined;
  /** 本轮等待者：本轮真正落盘（或失败）后统一 resolve，`await $save()` 才不会提前返回 */
  let pendingResolvers: Array<() => void> = [];
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** 正在 writeChain 中异步落盘的任务数 */
  let inFlightWrites = 0;

  function onChanged(changes: Record<string, chrome.storage.StorageChange>, areaName: string) {
    if (areaName !== storageArea || !Object.hasOwn(changes, key)) {
      return;
    }

    const newValue = changes[key].newValue;
    // 自己刚写进去的值会被回灌一次；不跳过的话，会用旧快照覆盖这期间用户/应用的新改动
    if (fingerprint(newValue) === lastWritten) {
      return;
    }

    if (newValue && typeof newValue === "object") {
      const incoming = newValue as Record<string, unknown>;
      const currentState = store.$state as Record<string, unknown>;
      const hasPendingSave = saveTimer !== undefined || pendingState !== undefined || inFlightWrites > 0;
      const keysToApply: string[] = [];

      for (const stateKey of Object.keys(incoming)) {
        const incomingFp = fingerprint(incoming[stateKey]);
        const currentFp = fingerprint(currentState[stateKey]);
        const isLocalDirty = stateKey in syncedFingerprints && currentFp !== syncedFingerprints[stateKey];
        // 若本上下文有未落盘改动，绝不用外部旧值冲掉本上下文脏字段，只更新基线指纹留待合并写入
        if (hasPendingSave && isLocalDirty) {
          syncedFingerprints[stateKey] = incomingFp;
          continue;
        }
        if (currentFp !== incomingFp) {
          keysToApply.push(stateKey);
        } else {
          syncedFingerprints[stateKey] = incomingFp;
        }
      }

      if (keysToApply.length > 0) {
        store.$patch((state) => {
          const target = state as Record<string, unknown>;
          for (const stateKey of keysToApply) {
            target[stateKey] = clonePlain(incoming[stateKey]);
          }
        });
        for (const stateKey of keysToApply) {
          syncedFingerprints[stateKey] = fingerprint(incoming[stateKey]);
        }
      }
    }
  }

  chrome.storage.onChanged.addListener(onChanged);

  /**
   * 写入串行链：同一 store 的写入依次执行。
   * 节流只保证「每个窗口最多触发一次」，但单次 `chrome.storage.set` 可能慢于窗口，
   * 只有链起来才能保证慢写时仍是「后写覆盖前写」而不是两个写并发乱序。
   * 链上的任务自己吞掉异常，所以这条链永远不会 reject。
   */
  let writeChain: Promise<void> = Promise.resolve();

  /** 窗口结束：按脏顶级字段与存储最新值合并落盘，避免整份旧快照覆盖其它上下文的新改动 */
  const flushPendingSave = () => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    const state = pendingState;
    const resolvers = pendingResolvers;
    pendingState = undefined;
    pendingResolvers = [];

    if (state === undefined) {
      resolvers.forEach((resolve) => resolve());
      return;
    }

    inFlightWrites += 1;
    writeChain = writeChain.then(async () => {
      try {
        // 恢复完成前不要写：此时 store 还是默认状态，写进去就把存储里的数据覆盖了
        await restorePromise;
        const localSnapshot = clonePlain(state as Record<string, unknown>);

        const { [key]: latestRaw } = await chrome.storage[storageArea].get(key);
        let toWrite: Record<string, unknown>;
        const externalUpdates: string[] = [];

        if (latestRaw && typeof latestRaw === "object" && !Array.isArray(latestRaw)) {
          const latestObj = latestRaw as Record<string, unknown>;
          const merged: Record<string, unknown> = { ...latestObj };
          const dirtyKeys = new Set<string>();

          for (const stateKey of Object.keys(localSnapshot)) {
            const localFp = fingerprint(localSnapshot[stateKey]);
            if (!(stateKey in syncedFingerprints) || localFp !== syncedFingerprints[stateKey]) {
              dirtyKeys.add(stateKey);
              merged[stateKey] = localSnapshot[stateKey];
            }
          }

          // 若无任何字段相对基线有差异（例如全量显式触发持久化），则按全量写入保底
          if (dirtyKeys.size === 0) {
            toWrite = localSnapshot;
          } else {
            toWrite = merged;
            for (const stateKey of Object.keys(latestObj)) {
              if (!dirtyKeys.has(stateKey)) {
                const currentFp = fingerprint((store.$state as Record<string, unknown>)[stateKey]);
                const remoteFp = fingerprint(latestObj[stateKey]);
                if (currentFp !== remoteFp) {
                  externalUpdates.push(stateKey);
                }
              }
            }
          }
        } else {
          toWrite = localSnapshot;
        }

        const serialized = JSON.stringify(toWrite);
        lastWritten = serialized; // 复用这次序列化结果做回声指纹，不额外开销
        await chrome.storage[storageArea].set({ [key]: JSON.parse(serialized) });

        // 将其它上下文写入的非脏字段同步回本上下文，并刷新全部已同步指纹
        if (externalUpdates.length > 0) {
          store.$patch((s) => {
            const target = s as Record<string, unknown>;
            for (const stateKey of externalUpdates) {
              target[stateKey] = clonePlain(toWrite[stateKey]);
            }
          });
        }
        recordSyncedFingerprints(toWrite);
      } catch (e) {
        console.error(`[PTD] 保存 store "${store.$id}" 失败：`, e);
      } finally {
        inFlightWrites = Math.max(0, inFlightWrites - 1);
        resolvers.forEach((resolve) => resolve());
      }
    });
  };

  /**
   * 150ms 窗口内的重复调用合并成一次落盘（trailing 边缘）；
   * 关键表单提交可传 `{ immediate: true }` 立即落盘，避免刚点保存就关页丢数据。
   */
  const $save = (newState = store.$state, options?: { immediate?: boolean }) =>
    new Promise<void>((resolve) => {
      pendingState = newState;
      pendingResolvers.push(resolve);
      if (options?.immediate) {
        flushPendingSave();
        return;
      }
      if (saveTimer === undefined) {
        saveTimer = setTimeout(flushPendingSave, SAVE_DELAY_MS);
      }
    });

  const handlePageHide = () => {
    if (saveTimer !== undefined || pendingState !== undefined) {
      flushPendingSave();
    }
  };
  if (typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener("pagehide", handlePageHide);
  }

  if (autoSaveType && Array.isArray(autoSaveType)) {
    store.$subscribe((mutation, state: any) => {
      if (autoSaveType.includes(mutation.type)) {
        $save(state);
      }
    });
  }

  /**
   * 只移除本插件注册的监听器。
   * ⚠️ 不要把它叫 `$dispose`：那会覆盖 Pinia 内建的 `$dispose`，而实现里又调用 `store.$dispose()`
   * → 无限递归（现在没有调用点，但一旦有人清理 store 就栈溢出）。
   */
  const $disposeWebExt = () => {
    if (saveTimer !== undefined || pendingState !== undefined) {
      flushPendingSave();
    }
    chrome.storage.onChanged.removeListener(onChanged);
    if (typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("pagehide", handlePageHide);
    }
  };

  return { $disposeWebExt, $save, $ready, $onReady };
}
