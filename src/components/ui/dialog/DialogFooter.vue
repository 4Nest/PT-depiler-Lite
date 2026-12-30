<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { cn } from "~/lib/utils";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();
</script>

<template>
  <div
    :class="
      cn(
        'flex flex-wrap items-center justify-end gap-2 border-t border-border/70 bg-muted/20 px-4 py-3 sm:px-5',
        props.class,
      )
    "
  >
    <slot />
  </div>
</template>
