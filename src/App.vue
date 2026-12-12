<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import { APP_ROUTE_PATHS } from '@/router/app-routes'

const appName = import.meta.env.VITE_APP_NAME || '塔罗自我探索'

const navItems = [
  { to: APP_ROUTE_PATHS.home, label: '首页' },
  { to: APP_ROUTE_PATHS.question, label: '提问' },
  { to: APP_ROUTE_PATHS.reading, label: '牌局' },
  { to: APP_ROUTE_PATHS.result, label: '结果' },
] as const
</script>

<template>
  <div class="app-shell">
    <header class="app-shell__header">
      <span class="app-shell__brand">{{ appName }}</span>
      <nav class="app-shell__nav">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
        >
          {{ item.label }}
        </RouterLink>
      </nav>
    </header>

    <main class="app-shell__main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.app-shell__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  padding: var(--space-md) var(--space-lg);
  border-bottom: 1px solid var(--color-border);
}

.app-shell__brand {
  font-weight: 600;
  letter-spacing: 0.08em;
}

.app-shell__nav {
  display: flex;
  gap: var(--space-md);
  font-size: 0.875rem;
}

.app-shell__nav a {
  color: var(--color-text-muted);
  text-decoration: none;
}

.app-shell__nav a.router-link-active {
  color: var(--color-accent);
}

.app-shell__main {
  flex: 1;
  padding: var(--space-lg);
}
</style>
