<script setup>
import { ref } from 'vue'

const night = ref(false)
</script>

<template>
  <main :class="{ night }">
    <div class="sky" aria-hidden="true"></div>
    <section>
      <p class="stack">Vue 3 / __LANGUAGE__</p>
      <h1>Ikaros</h1>
      <p>
        编辑
        <code>src/__APP__</code>
        ，保存后查看变化。
      </p>
      <div class="actions">
        <button type="button" @click="night = !night">
          {{ night ? '切换到日间' : '切换到夜航' }}
        </button>
        <a
          href="https://github.com/umbrella22/ikaros/tree/master/packages/ikaros#readme"
        >
          查看文档 ↗
        </a>
      </div>
    </section>
  </main>
</template>
