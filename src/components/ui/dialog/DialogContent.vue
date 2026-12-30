<script setup lang="ts">
import { ref, type ComponentPublicInstance, type HTMLAttributes } from "vue";
import { DialogClose, DialogContent as RekaDialogContent, DialogOverlay, DialogPortal } from "reka-ui";
import { X } from "lucide-vue-next";
import { cn, isInteractInsideCurrentOrUpperLayer, usePortalTarget } from "~/lib/utils";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    class?: HTMLAttributes["class"];
    hideClose?: boolean;
    preventOutsideClose?: boolean;
  }>(),
  {
    hideClose: false,
    preventOutsideClose: false,
  },
);

const portalTarget = usePortalTarget();
const contentRef = ref<ComponentPublicInstance | HTMLElement | null>(null);

function getDialogElement(): HTMLElement | null {
  const raw = contentRef.value;
  if (!raw) return null;
  if (raw instanceof HTMLElement) return raw;
  return (raw.$el as HTMLElement | null) ?? null;
}

function handleInteractOutside(e: any) {
  if (props.preventOutsideClose || isInteractInsideCurrentOrUpperLayer(getDialogElement(), e)) {
    e.preventDefault();
  }
}

function handleEscapeKeyDown(e: any) {
  if (props.preventOutsideClose) {
    e.preventDefault();
  }
}
</script>

<template>
  <DialogPortal :to="portalTarget">
    <DialogOverlay
      class="fixed inset-0 z-50 bg-black/40 backdrop-blur-[4px] dark:bg-black/62 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 duration-180"
    />
    <RekaDialogContent
      ref="contentRef"
      v-bind="$attrs"
      :aria-describedby="undefined"
      :class="
        cn(
          'fixed left-1/2 top-1/2 z-50 flex max-h-[86dvh] w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-0 overflow-hidden rounded-2xl border border-border/80 bg-card text-card-foreground [box-shadow:0_24px_64px_-12px_rgba(15,23,42,0.28),0_6px_20px_-4px_rgba(15,23,42,0.1),0_0_0_1px_rgba(15,23,42,0.03)] dark:border-white/12 dark:[box-shadow:0_28px_72px_-12px_rgba(0,0,0,0.72),0_6px_20px_-4px_rgba(0,0,0,0.45)] duration-180 ease-[cubic-bezier(0.16,1,0.3,1)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:zoom-in-[0.98] max-[640px]:inset-x-0 max-[640px]:bottom-0 max-[640px]:left-0 max-[640px]:top-auto max-[640px]:max-h-[92dvh] max-[640px]:w-full max-[640px]:max-w-none max-[640px]:translate-x-0 max-[640px]:translate-y-0 max-[640px]:rounded-t-2xl max-[640px]:rounded-b-none max-[640px]:border-x-0 max-[640px]:border-b-0 max-[640px]:pb-[env(safe-area-inset-bottom)] max-[640px]:data-[state=closed]:zoom-out-100 max-[640px]:data-[state=open]:zoom-in-100 max-[640px]:data-[state=closed]:slide-out-to-bottom-4 max-[640px]:data-[state=open]:slide-in-from-bottom-4',
          props.class,
        )
      "
      @interact-outside="handleInteractOutside"
      @escape-key-down="handleEscapeKeyDown"
    >
      <slot />
      <DialogClose
        v-if="!props.hideClose"
        class="absolute right-3.5 top-3.5 inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none"
      >
        <X class="size-4" />
        <span class="sr-only">Close</span>
      </DialogClose>
    </RekaDialogContent>
  </DialogPortal>
</template>
