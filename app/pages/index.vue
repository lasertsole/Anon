<template>
  <div class="root">
    <SvgEditorGrandStaff />
    <DomDrawer>
      <template #repeat><DomRepeatBar /></template>
      <template #file><DomScoreFileBar /></template>
      <template #keyboard><DomKeyboardPiano /></template>
    </DomDrawer>
    <DomPlayerBar />
  </div>
</template>

<script lang="ts" setup>
import { DomDrawer, DomPlayerBar, DomKeyboardPiano, DomRepeatBar, DomScoreFileBar } from '#components';

definePageMeta({ keepalive: true });
</script>

<style lang="scss" scoped>
.root {
  // 导航已改成 .layout 顶条（正常流），这里占剩余空间，避免 100vh + 顶条超出视口。
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  // 画布是双谱表大谱表（可纵向滚动），需要一条明确的列方向 flex 链把高度传下去。
  display: flex;
  flex-direction: column;
}
</style>
