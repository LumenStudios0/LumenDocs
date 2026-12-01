<script setup lang="ts">
// How to connect a server to this dashboard with its link command (Gladiator 1.4.1+, Centurion 1.3.0+).
import { useBrand } from './dashboard-brand'
const brand = useBrand()
defineProps<{ compact?: boolean }>()
const emit = defineEmits<{ (event: 'open-servers'): void }>()
</script>

<template>
  <div class="pdl pd-card" :class="{ compact }">
    <p class="pdl-kicker">{{ compact ? 'This server has not connected yet' : 'Link a server' }}</p>
    <h2>Connect your server in under a minute</h2>
    <p class="pdl-lead">Run one command on your server, click the link it gives you, and confirm here. No restart and no token to paste.</p>

    <ol class="pdl-steps">
      <li>
        <strong>Run the command</strong>
        <span>In game or in the server console:</span>
        <code class="pdl-cmd">{{ brand.linkCommand }}</code>
        <small>Needs <code>{{ brand.linkPermission }}</code>, which operators have by default.</small>
      </li>
      <li>
        <strong>Click the link</strong>
        <span>A purple <em>[Open dashboard link]</em> appears in chat. From the console, open the link it prints.</span>
      </li>
      <li>
        <strong>Confirm on lumenstudio.fyi</strong>
        <span>Sign in with the Discord account that owns your {{ brand.name }} license, check the code matches your console, then press <em>Link this server</em>.</span>
      </li>
      <li>
        <strong>Done</strong>
        <span>Within a few seconds the server shows <em>Linked to … {{ brand.name }} dashboard</em> in chat and appears in your server menu.</span>
      </li>
    </ol>

    <template v-if="!compact">
      <h3>Good to know</h3>
      <ul class="pdl-notes">
        <li>The link works once and expires after 10 minutes. Running the command again gives you a new one.</li>
        <li>Linking the same server again reuses its entry here, so it does not use up another slot. Up to 10 servers per license.</li>
        <li>{{ brand.name }} turns <code>dashboard.enabled</code> on and saves the token in <code>{{ brand.tokenFile }}</code> for you.</li>
        <li>Folia: linking works, but live sync stays off on Folia for now.</li>
      </ul>

      <h3>If it doesn't work</h3>
      <ul class="pdl-notes">
        <li><b>“Unknown command”</b>: update to {{ brand.minVersion }} or newer.</li>
        <li><b>“Could not reach the dashboard service”</b>: the server can't make outbound HTTPS requests to lumenstudio.fyi. Check your host's firewall.</li>
        <li><b>“You need an active {{ brand.name }} license”</b>: sign in with the Discord account the license is on, or claim your license under Account first.</li>
        <li><b>“already has 10 connected servers”</b>: disconnect one you no longer use on the Servers tab.</li>
      </ul>

      <h3>Other ways to connect</h3>
      <ul class="pdl-notes">
        <li><b>License key:</b> with <code>license-key</code> set and <code>dashboard.link-by-license: true</code> (the default), set <code>dashboard.enabled: true</code> and restart. Open this dashboard once first.</li>
        <li><b>Manual token:</b> create one on the <a href="#" @click.prevent="emit('open-servers')">Servers</a> tab and paste it into <code>dashboard.token</code>.</li>
      </ul>
      <p class="pdl-more"><a :href="brand.guide">Full dashboard guide →</a></p>
    </template>
  </div>
</template>

<style scoped>
.pdl h2 { margin: 0 0 6px; }
.pdl h3 { margin: 20px 0 8px; font-size: 14px; }
.pdl-kicker { margin: 0 0 6px; color: var(--vp-c-brand-1); font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
.pdl-lead { margin: 0 0 16px; color: var(--vp-c-text-2); }
.pdl-steps { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; counter-reset: step; }
.pdl-steps li { position: relative; display: grid; gap: 4px; padding: 12px 14px 12px 48px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg); counter-increment: step; }
.pdl-steps li::before { content: counter(step); position: absolute; left: 14px; top: 12px; display: grid; width: 24px; height: 24px; place-items: center; border-radius: 50%; background: var(--vp-c-brand-1); color: #fff; font-size: 12px; font-weight: 700; }
.pdl-steps span { color: var(--vp-c-text-2); font-size: 13px; line-height: 1.55; }
.pdl-steps small { color: var(--vp-c-text-3); font-size: 12px; }
.pdl-cmd { justify-self: start; margin-top: 2px; padding: 6px 10px !important; font-size: 13px !important; }
.pdl-notes { margin: 0; padding-left: 18px; color: var(--vp-c-text-2); font-size: 13px; line-height: 1.7; }
.pdl-more { margin: 16px 0 0; font-size: 13px; }
.pdl.compact .pdl-steps { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
</style>
