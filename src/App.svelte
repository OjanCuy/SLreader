<script lang="ts">
  import { onMount } from "svelte";
  import { closeWindow, getTheme, keepWindowOpen, onCloseRequested, type LibrarySummary } from "./lib/api";
  import { saveBeforeClose } from "./lib/closing";
  import Button from "./lib/components/Button.svelte";
  import ToastRegion from "./lib/components/ToastRegion.svelte";
  import { applyTheme } from "./lib/theme";
  import CloseUnsavedDialog from "./screens/CloseUnsavedDialog.svelte";
  import LibrariesScreen from "./screens/LibrariesScreen.svelte";
  import Workspace from "./screens/Workspace.svelte";

  /** The open library; the Libraries screen is shown while there is none. */
  let current = $state<LibrarySummary>();

  // The theme chosen in Settings (FR-08.5). Until it is read, Windows decides.
  onMount(async () => {
    try {
      applyTheme((await getTheme()) ?? "system");
    } catch (failure) {
      console.error("The theme could not be read", failure);
    }
  });

  // Closing the window (T-55): what is still waiting is saved first. When something
  // could not be saved, the user decides; the changes stay on screen until then.
  let askingToClose = $state(false);
  let closing = false;

  onMount(() => {
    const stop = onCloseRequested(async () => {
      if (closing) return;
      if (askingToClose) {
        // Asked again while the question is open: it stays the question.
        keepWindowOpen().catch(() => {});
        return;
      }
      closing = true;
      try {
        if (await saveBeforeClose()) {
          await closeWindow();
          return;
        }
        await keepWindowOpen();
        askingToClose = true;
      } catch (failure) {
        console.error("The window could not be closed", failure);
      } finally {
        closing = false;
      }
    });
    stop.catch((failure) => console.error("Closing is not watched", failure));
    return () => {
      stop.then((unlisten) => unlisten()).catch(() => {});
    };
  });

  function closeAnyway() {
    askingToClose = false;
    closeWindow().catch((failure) => console.error("The window could not be closed", failure));
  }

  // Component gallery (T-05), development only: import.meta.env.DEV is false in releases.
  const gallery = import.meta.env.DEV ? () => import("./gallery/Gallery.svelte") : null;
  let showGallery = $state(false);
</script>

{#if current}
  <!-- A new session means another library: mount again so no screen state carries over. -->
  {#key current.session}
    <Workspace
      library={current}
      onswitch={(library) => (current = library)}
      onshowall={() => (current = undefined)}
    />
  {/key}
{:else}
  <LibrariesScreen onopen={(library) => (current = library)} />
{/if}

{#if gallery}
  <div class="dev">
    <Button variant="ghost" onclick={() => (showGallery = !showGallery)}>
      Component gallery (dev)
    </Button>
  </div>
  {#if showGallery}
    {#await gallery() then { default: Gallery }}
      <Gallery />
    {/await}
  {/if}
{/if}

<ToastRegion />

{#if askingToClose}
  <CloseUnsavedDialog onclose={() => (askingToClose = false)} onconfirm={closeAnyway} />
{/if}

<style>
  .dev {
    max-width: 720px;
    margin: var(--space-12) auto var(--space-3);
    padding: 0 var(--panel-padding);
  }
</style>
