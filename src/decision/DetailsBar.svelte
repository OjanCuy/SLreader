<!--
  DetailsBar (Brief Section 8), only in the stacked layout: stays at the bottom of the
  reader with the open paper's decision, short reason, and number of highlights, so the
  status can be read without scrolling. "Details ↓" goes to the tabs below.
-->
<script lang="ts">
  import type { Decision } from "../lib/api";
  import Button from "../lib/components/Button.svelte";
  import { DECISION_LABELS, DETAILS, highlightsText } from "../screens/paperListTexts";
  import DecisionIcon from "./DecisionIcon.svelte";

  interface Props {
    /** Null while it is being read. */
    decision: Decision | null;
    /** The code of the exclusion reason, if the paper is excluded and has one. */
    reasonCode: string | null;
    /** Null while they are being read. */
    highlights: number | null;
    ondetails: () => void;
  }

  let { decision, reasonCode, highlights, ondetails }: Props = $props();
</script>

<div class="bar">
  {#if decision}
    <span class="decision">
      <DecisionIcon {decision} />
      {DECISION_LABELS[decision]}{reasonCode ? ` · ${reasonCode}` : ""}
    </span>
  {/if}
  {#if highlights !== null}<span class="count">{highlightsText(highlights)}</span>{/if}
  <span class="go"><Button onclick={ondetails}>{DETAILS}</Button></span>
</div>

<style>
  .bar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-1) var(--panel-padding);
    border-top: 1px solid var(--border-subtle);
    background: var(--surface-panel);
  }

  .decision {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-weight: 600;
  }

  .count {
    color: var(--text-secondary);
  }

  .go {
    margin-left: auto;
  }
</style>
