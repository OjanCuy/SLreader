<!--
  DecisionIcon (Brief Section 8): a check in a circle for include, a cross for exclude,
  a dash for undecided. Never color alone: the shape differs, and the text or name of
  what contains it says the decision.
-->
<script lang="ts">
  import type { Decision } from "../lib/api";
  import Icon, { type IconName } from "../lib/components/Icon.svelte";

  let { decision, size = 16 }: { decision: Decision; size?: number } = $props();

  const ICONS: Record<Decision, IconName> = {
    include: "check-circle",
    exclude: "close",
    undecided: "minus",
  };
</script>

<span class={decision}><Icon name={ICONS[decision]} {size} /></span>

<style>
  span {
    display: inline-flex;
    flex: none;
  }

  .include {
    color: var(--decision-include);
  }

  .exclude {
    color: var(--decision-exclude);
  }

  .undecided {
    color: var(--decision-undecided);
  }
</style>
