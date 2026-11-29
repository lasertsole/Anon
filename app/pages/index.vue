<template>
    <div class="root">
        <LazySvgStaffPaper/>
        <DomDrawer/>
        <DomPlayerBar/>
        <DomRepeatBar/>
        <DomKeyboardPiano/>
    </div>
</template>

<script lang="ts" setup>
import { DomDrawer, DomPlayerBar, DomKeyboardPiano, DomRepeatBar } from '#components';


</script>

<style lang="scss" scoped>
    @use "sass:math";
    @use "@/common.scss" as common;

    .root{
        @include common.fullViewWindow;
    }
</style>