<!--
  PaperList / PaperRow (Brief Section 6 and 8): every paper with its decision,
  reference number, year, last read page, number of highlights, and title. The
  open paper has the accent background. Extracting, missing file, and no text are
  said below the row.
-->
<script lang="ts">
  import DecisionIcon from "../decision/DecisionIcon.svelte";
  import type { PaperListItem } from "../lib/api";
  import Icon from "../lib/components/Icon.svelte";
  import ProgressBar from "../lib/components/ProgressBar.svelte";
  import { NO_TEXT, paperDetails, paperLabel, paperName } from "./paperListTexts";

  interface Props {
    papers: PaperListItem[];
    selected: string | null;
    onselect: (id: string) => void;
  }

  let { papers, selected, onselect }: Props = $props();
</script>

<ul>
  {#each papers as paper (paper.id)}
    <li class:selected={paper.id === selected}>
      <button
        type="button"
        aria-label={paperLabel(paper)}
        aria-current={paper.id === selected ? "true" : undefined}
        onclick={() => onselect(paper.id)}
      >
        <DecisionIcon decision={paper.decision} />
        <span class="text">
          <span class="details">{paperDetails(paper)}</span>
          <span class="name">{paperName(paper)}</span>
        </span>
      </button>
      {#if paper.extracting}
        <ProgressBar label="Extracting text…" indeterminate />
      {/if}
      {#if paper.fileMissing}
        <span class="note missing"><Icon name="error" />PDF file is missing.</span>
      {:else if paper.textStatus === "no_text"}
        <span class="note"><Icon name="info" />{NO_TEXT}</span>
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--border-subtle);
    list-style: none;
  }

  li {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-1) var(--space-2);
    border-bottom: 1px solid var(--border-subtle);
  }

  li.selected {
    background: var(--accent-subtle);
  }

  button {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-height: var(--target-dense);
    padding: var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
  }

  button:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
  }

  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .details {
    color: var(--text-secondary);
    font: var(--type-caption);
    font-variant-numeric: var(--type-numeric);
  }

  .name {
    font: var(--type-paper-list);
    overflow-wrap: anywhere;
  }

  button:hover .name {
    text-decoration: underline;
  }

  .note {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-1);
    color: var(--text-secondary);
    font: var(--type-caption);
  }

  .missing {
    color: var(--status-error);
  }
</style>
