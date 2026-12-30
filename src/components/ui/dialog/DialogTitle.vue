<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DialogTitle as RekaDialogTitle } from "reka-ui";
import { cn } from "~/lib/utils";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();
</script>

<template>
  <RekaDialogTitle
    :class="cn('flex items-center gap-2 text-[15px] font-semibold leading-none tracking-[-0.015em]', props.class)"
  >
    <slot />
  </RekaDialogTitle>
</template>
