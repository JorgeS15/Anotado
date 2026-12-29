<script lang="ts">
  let { text }: { text: string } = $props();
  // Only render text nodes and fixed markup, even for HTML pasted into a note.
  const parts = $derived(text.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_|~~[^~\n]+~~)/g));
</script>

<div class="preview">{#each parts as part, i}{#if i % 2 === 0}{part}{:else if part.startsWith('**')}<strong>{part.slice(2,-2)}</strong>{:else if part.startsWith('_')}<em>{part.slice(1,-1)}</em>{:else}<s>{part.slice(2,-2)}</s>{/if}{/each}</div>

<style>
  .preview { white-space:pre-wrap; overflow-wrap:anywhere; line-height:var(--spacing,1.55); flex:1 0 auto }
</style>
