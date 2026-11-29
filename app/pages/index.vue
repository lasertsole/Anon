<template>
    <div class="root">
        <LazySvgStaffPaper/>
        <DomDrawer/>
        <DomPlayerBar/>
        <DomKeyboardPiano/>
    </div>
</template>

<script lang="ts" setup>
import { DomDrawer, DomPlayerBar, DomKeyboardPiano } from '#components';


</script>

<style lang="scss" scoped>
    @use "sass:math";
    @use "@/common.scss" as common;

    .root{
        @include common.fullViewWindow;
    }
</style>