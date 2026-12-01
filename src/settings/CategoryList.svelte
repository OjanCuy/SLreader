<!--
  Settings → Highlight categories (FR-08.6, T-62): 1 to 8 rows with a drag handle, a
  color, a name, and delete. A color another category has is not offered; a name
  another category has is not saved. The last category cannot be deleted. Deleting a
  category in use asks where its highlights go, so none is lost (O-10).
  Text approved in T-62.
-->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { PaletteColor } from "../lib/api";
  import Button from "../lib/components/Button.svelte";
  import Dialog from "../lib/components/Dialog.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import IconButton from "../lib/components/IconButton.svelte";
  import Select from "../lib/components/Select.svelte";
  import TextField from "../lib/components/TextField.svelte";
  import { showToast } from "../lib/components/toasts.svelte";
  import { GENERIC_ERROR } from "../lib/libraryTexts";
  import { MAX_CATEGORIES, type CategoryRow, type CategoryStore } from "./categoryStore.svelte";
  import {
    CATEGORIES_FULL,
    CATEGORIES_NOTE,
    COLOR_LABEL,
    COLOR_NAMES,
    DELETE_CATEGORY_TITLE,
    deleteCategoryMessage,
    DUPLICATE_NAME,
    LAST_CATEGORY,
    MOVE_TO_LABEL,
    NAME_LABEL,
    PALETTE,
    REQUIRED,
  } from "./settingsTexts";

  interface Props {
    store: CategoryStore;
    readOnly: boolean;
  }

  let { store, readOnly }: Props = $props();

  const id = $props.id();

  // Untracked: a failed load must not start itself again.
  $effect(() => {
    const shown = store;
    untrack(() => shown.load());
  });

  let items = $state<HTMLElement>();

  const full = $derived(store.rows.length >= MAX_CATEGORIES);

  function colorOptions(row: CategoryRow) {
    const taken = store.takenColors(row);
    return PALETTE.map((color) => ({ value: color, label: COLOR_NAMES[color], disabled: taken.has(color) }));
  }

  function nameError(row: CategoryRow): string | undefined {
    if (row.label.trim() === "") return row.stored !== null || row.touched ? REQUIRED : undefined;
    return store.duplicate(row) ? DUPLICATE_NAME : undefined;
  }

  async function add() {
    if (!store.add()) return;
    await tick();
    items?.querySelector<HTMLInputElement>("li:last-child .name input")?.focus();
  }

  // ---- Delete ----

  let confirming = $state<{ row: CategoryRow; uses: number; moveTo: string } | null>(null);
  let deleting = $state(false);
  let asking = false;

  async function askToDelete(row: CategoryRow) {
    if (asking || !store.canDelete(row)) return;
    asking = true;
    try {
      const uses = await store.askToRemove(row);
      if (uses === null) return;
      confirming = { row, uses, moveTo: store.moveTargets(row)[0]?.id ?? "" };
    } catch {
      showToast(GENERIC_ERROR, "error");
    } finally {
      asking = false;
    }
  }

  async function confirmDelete() {
    if (!confirming || deleting) return;
    const { row, uses, moveTo } = confirming;
    deleting = true;
    try {
      await store.remove(row, uses > 0 ? moveTo : null);
    } finally {
      deleting = false;
      confirming = null;
    }
  }

  // ---- Reorder ----

  async function moveByKey(event: KeyboardEvent, row: CategoryRow, index: number) {
    const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    if (!store.move(row, index + by)) return;
    store.saveOrder();
    // Moving the row in the page takes the focus away.
    await tick();
    handle.focus();
  }

  let dragging = $state<number | null>(null);
  let stopDrag: (() => void) | undefined;

  // Pointer events: the web view's own drag and drop is taken by the file drop (T-12).
  function startDrag(event: PointerEvent, row: CategoryRow) {
    if (event.button !== 0) return;
    event.preventDefault();
    stopDrag?.();
    dragging = row.key;
    let moved = false;
    const onmove = (move: PointerEvent) => {
      // The row goes after every other row whose middle is above the pointer.
      const others = [...(items?.children ?? [])].filter(
        (item) => item.getAttribute("data-key") !== String(row.key),
      );
      const to = others.filter((item) => {
        const box = item.getBoundingClientRect();
        return box.top + box.height / 2 < move.clientY;
      }).length;
      if (store.move(row, to)) moved = true;
    };
    const finish = () => {
      stopDrag?.();
      if (moved) store.saveOrder();
    };
    window.addEventListener("pointermove", onmove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    stopDrag = () => {
      window.removeEventListener("pointermove", onmove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      dragging = null;
      stopDrag = undefined;
    };
  }

  $effect(() => () => stopDrag?.());
</script>

<p class="note">{CATEGORIES_NOTE}</p>

{#if store.status === "error"}
  <p class="problem" role="alert"><Icon name="error" />{GENERIC_ERROR}</p>
{:else if store.status === "ready"}
  <ul bind:this={items}>
    {#each store.rows as row, index (row.key)}
      <li data-key={row.key} class:dragging={dragging === row.key}>
        {#if !readOnly}
          <button
            type="button"
            class="handle"
            aria-label="Reorder"
            title="Reorder"
            disabled={row.id === null}
            onpointerdown={(event) => startDrag(event, row)}
            onkeydown={(event) => moveByKey(event, row, index)}
          >
            <Icon name="drag" />
          </button>
        {/if}
        <span class="swatch" style:background="var(--hl-{row.color}-swatch)"></span>
        <div class="color">
          <Select
            label={COLOR_LABEL}
            options={colorOptions(row)}
            value={row.color}
            disabled={readOnly}
            onchange={(event) => store.recolor(row, event.currentTarget.value as PaletteColor)}
          />
        </div>
        <div class="name">
          <TextField
            label={NAME_LABEL}
            value={row.label}
            error={nameError(row)}
            readonly={readOnly}
            oninput={(event) => store.rename(row, event.currentTarget.value)}
            onblur={() => store.leave(row)}
          />
        </div>
        {#if !readOnly}
          {@const allowed = store.canDelete(row)}
          <!-- A disabled button shows no tooltip of its own. -->
          <span class="remove" title={allowed ? undefined : LAST_CATEGORY}>
            <IconButton
              icon="trash"
              label="Delete"
              disabled={!allowed}
              aria-describedby={allowed ? undefined : `${id}-last`}
              onclick={() => askToDelete(row)}
            />
          </span>
        {/if}
      </li>
    {/each}
  </ul>
  <p id="{id}-last" hidden>{LAST_CATEGORY}</p>

  {#if !readOnly}
    <div class="actions">
      <Button icon="plus" disabled={full} onclick={add}>Add</Button>
      {#if full}<p class="note">{CATEGORIES_FULL}</p>{/if}
    </div>
  {/if}
{/if}

{#if confirming}
  {@const targets = store.moveTargets(confirming.row)}
  <Dialog open title={DELETE_CATEGORY_TITLE} busy={deleting} onclose={() => (confirming = null)}>
    <p class="message">
      {deleteCategoryMessage(confirming.row.stored?.label ?? confirming.row.label, confirming.uses)}
    </p>
    {#if confirming.uses > 0}
      <Select
        label={MOVE_TO_LABEL}
        options={targets.map((target) => ({ value: target.id, label: target.label }))}
        bind:value={confirming.moveTo}
      />
    {/if}
    {#snippet actions()}
      <Button data-autofocus onclick={() => (confirming = null)}>Cancel</Button>
      <Button
        variant="danger"
        loading={deleting}
        disabled={confirming !== null && confirming.uses > 0 && confirming.moveTo === ""}
        onclick={confirmDelete}
      >
        {confirming !== null && confirming.uses > 0 ? "Move and delete" : "Delete"}
      </Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-2);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--surface-panel);
  }

  li.dragging {
    border-color: var(--accent);
    background: var(--accent-subtle);
  }

  .color {
    flex: none;
    width: 128px;
  }

  .name {
    flex: 1;
    min-width: 0;
  }

  /* Level with the inputs, below their labels. */
  .handle,
  .remove {
    align-self: flex-start;
    margin-top: var(--space-6);
  }

  .swatch {
    flex: none;
    width: 16px;
    height: 16px;
    margin-top: calc(var(--space-6) + (var(--target-dense) - 16px) / 2);
    border-radius: var(--radius-full);
  }

  .remove {
    display: inline-flex;
  }

  /* So that the pointer reaches the wrapper and its tooltip. */
  .remove :global(button:disabled) {
    pointer-events: none;
  }

  .handle {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--target-dense);
    height: var(--target-dense);
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    cursor: grab;
    touch-action: none;
  }

  .handle:hover:not(:disabled) {
    background: var(--surface-sunken);
  }

  .handle:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
  }

  .handle:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .dragging .handle {
    cursor: grabbing;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .note {
    margin: 0;
    color: var(--text-secondary);
  }

  .message {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .problem {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--status-error);
  }
</style>
