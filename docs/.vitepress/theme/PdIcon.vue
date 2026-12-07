<script setup lang="ts">
// PebbleHost-style outline icons (24x24, 1.8px stroke, currentColor).
defineProps<{ name: string; size?: number }>()
const PATHS: Record<string, string[]> = {
  map: ['M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z', 'M9 4v13.5', 'M15 6.5V20'],
  camera: ['M3 8h4l1.6-2.5h6.8L17 8h4v11H3z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z'],
  users: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M2.5 20a6.5 6.5 0 0 1 13 0', 'M16 4.5a3.5 3.5 0 0 1 0 6.5', 'M18 14a6 6 0 0 1 3.5 6'],
  film: ['M4 5h16v14H4z', 'M8 5v14', 'M16 5v14', 'M4 9.5h4', 'M4 14.5h4', 'M16 9.5h4', 'M16 14.5h4'],
  alert: ['M12 3.5 2.5 20h19z', 'M12 10v5', 'M12 17.6v.1'],
  terminal: ['M3 5h18v14H3z', 'm7 10 3 2.5L7 15', 'M12.5 15H17'],
  shield: ['M12 3 4.5 6v5.5c0 4.6 3.1 8 7.5 9.5 4.4-1.5 7.5-4.9 7.5-9.5V6z', 'm9 12 2.2 2.2L15.5 10'],
  server: ['M4 4h16v6H4z', 'M4 14h16v6H4z', 'M7.5 7v.1', 'M7.5 17v.1'],
  profile: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0', 'M9 16.5h6'],
  note: ['M5 3h10l4 4v14H5z', 'M15 3v4h4', 'M8.5 12h7', 'M8.5 16h5'],
  gavel: ['m13 4 5 5', 'm10 7 5 5', 'M11.5 5.5 6.5 10.5', 'm14 10-9 9', 'M3.5 20.5h8'],
  heat: ['M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-1.7.7-3 1.8-4 .2 1.2.9 2 1.7 2.2C10 8 11 5.5 12 3z'],
  trend: ['M3 20h18', 'm4 15 5-5 4 3.5L20 6', 'M15 6h5v5'],
  pulse: ['M3 12h4l2.5-6 4 12 2.5-6H21'],
  spark: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'M18.5 16.5v4', 'M16.5 18.5h4'],
  key: ['M8 15a4 4 0 1 1 3.7-5.5H21v3h-2.5v2.5H16v-2.5h-4.3A4 4 0 0 1 8 15z'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5.5l3.5 2'],
  eye: ['M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  chevron: ['m6 9 6 6 6-6'],
  bolt: ['M13 2.5 4.5 14H11l-1 7.5L19.5 10H13z'],
  link: ['M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2', 'M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2'],
  tag: ['M3 12.5V4h8.5L20.5 13l-7.5 7.5z', 'M7.5 8h.1'],
  ticket: ['M3 8V6h18v2a2 2 0 0 0 0 4v2H3v-2a2 2 0 0 0 0-4z', 'M14 6v12'],
  mail: ['M3 5h18v14H3z', 'm3 6 9 7 9-7'],
  gift: ['M4 10h16v10H4z', 'M3 7h18v3H3z', 'M12 7v13', 'M12 7c-1.5-3-5-3-5-.5S9.5 7 12 7z', 'M12 7c1.5-3 5-3 5-.5S14.5 7 12 7z'],
  chart: ['M4 20h16', 'M7 16v-5', 'M12 16V7', 'M17 16v-8'],
  wave: ['M5 11V7a1.5 1.5 0 0 1 3 0v4', 'M8 11V5a1.5 1.5 0 0 1 3 0v6', 'M11 11V6a1.5 1.5 0 0 1 3 0v6l2-1a1.5 1.5 0 0 1 2.5 1.2L17 17a6 6 0 0 1-6 4H9a6 6 0 0 1-5-3l-1-3'],
  book: ['M4 4.5h6a2 2 0 0 1 2 2V20a1.5 1.5 0 0 0-1.5-1.5H4z', 'M20 4.5h-6a2 2 0 0 0-2 2V20a1.5 1.5 0 0 1 1.5-1.5H20z'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M12 3v2.4', 'M12 18.6V21', 'M3 12h2.4', 'M18.6 12H21', 'm5.6 5.6 1.7 1.7', 'm16.7 16.7 1.7 1.7', 'm5.6 18.4 1.7-1.7', 'm16.7 7.3 1.7-1.7'],
}
</script>

<template>
  <svg class="pd-svg" :width="size || 18" :height="size || 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path v-for="(d, index) in PATHS[name] || PATHS.grid" :key="index" :d="d" />
  </svg>
</template>

<style scoped>
.pd-svg { flex: none; display: inline-block; vertical-align: -3px; }
</style>
