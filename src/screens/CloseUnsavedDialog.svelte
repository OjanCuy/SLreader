<!--
  Asked when the window is closed while changes could not be saved (PRD Section 8 and
  9, T-55). Focus starts on the safe button: keeping the window open keeps the
  changes on screen, with their "Try again". The text was approved in T-55.
-->
<script lang="ts">
  import Button from "../lib/components/Button.svelte";
  import Dialog from "../lib/components/Dialog.svelte";
  import { SAVE_ERROR } from "../lib/libraryTexts";

  interface Props {
    onclose: () => void;
    onconfirm: () => void;
  }

  let { onclose, onconfirm }: Props = $props();
</script>

<Dialog open title="Close without saving?" {onclose}>
  <p>{SAVE_ERROR} Changes that weren't saved will be lost.</p>
  {#snippet actions()}
    <Button data-autofocus onclick={onclose}>Keep open</Button>
    <Button variant="danger" onclick={onconfirm}>Close anyway</Button>
  {/snippet}
</Dialog>

<style>
  p {
    margin: 0;
  }
</style>
