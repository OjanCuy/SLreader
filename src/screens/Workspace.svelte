<!--
  S-02 Workspace (Brief Section 6 and 9): the top bar, the paper list on the left, the
  reader in the middle, and the Decision and Highlights tabs on the right. The paper
  list can be hidden, which is remembered (FR-08.5).
  Below 1100 px the layout is stacked: the list is a drawer over the reader (closed at
  first), the tabs are below the reader, and DetailsBar keeps the status in view. Both
  layouts use the same elements, so the reader keeps its place when the window is
  resized.
  App.svelte mounts it again for every opened library, so no state carries over.
-->
<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import DecisionPanel from "../decision/DecisionPanel.svelte";
  import DetailsBar from "../decision/DetailsBar.svelte";
  import { createDecisionStore } from "../decision/decisionStore.svelte";
  import SummaryBar from "../decision/SummaryBar.svelte";
  import {
    checkRestore,
    countNoteLinks,
    deletePaper,
    exportBackup,
    exportDecisions,
    exportExtraction,
    exportMarkdown,
    getLeftHidden,
    getSummary,
    importPdfs,
    listExtractionTags,
    listPapers,
    onPaperTextChanged,
    openLibrary,
    paperForRefNo,
    pickBackup,
    pickPdfs,
    restoreBackup,
    setLeftHidden,
    updateNoteLinks,
    type FileExport,
    type LibraryError,
    type LibrarySummary,
    type PaperListItem,
    type RestorePreview,
    type Summary,
  } from "../lib/api";
  import {
    BACKUP_ITEM,
    backupErrorMessage,
    overLimitMessage,
    PAPER_LIMIT,
    RESTORE_ITEM,
    restoredMessage,
  } from "../lib/backupTexts";
  import Button from "../lib/components/Button.svelte";
  import EmptyState from "../lib/components/EmptyState.svelte";
  import IconButton from "../lib/components/IconButton.svelte";
  import InlineBanner from "../lib/components/InlineBanner.svelte";
  import Menu, { type MenuItem } from "../lib/components/Menu.svelte";
  import TabBar, { tabId, tabPanelId } from "../lib/components/TabBar.svelte";
  import { dismissToast, showToast } from "../lib/components/toasts.svelte";
  import { ADD_ANYWAY, identicalMessage, importMessages, SKIP } from "../lib/importTexts";
  import { LIBRARY_PROBLEMS } from "../lib/libraryProblems";
  import {
    CLOUD_WARNING,
    GENERIC_ERROR,
    libraryErrorMessage,
    libraryTitle,
    SAVE_ERROR,
  } from "../lib/libraryTexts";
  import { noPaperMessage, updatedMessage } from "../lib/refLinks";
  import {
    DECISIONS_ITEM,
    exportedFilesMessage,
    exportedMessage,
    EXTRACTION_ITEM,
    fileInUseMessage,
    MARKDOWN_ITEM,
    NO_TAGS_TO_EXPORT,
    NOTHING_TO_EXPORT,
    SAVE_AS,
  } from "../lib/exportTexts";
  import { createHighlightStore } from "../reader/highlightStore.svelte";
  import HighlightsPanel from "../reader/HighlightsPanel.svelte";
  import Reader from "../reader/Reader.svelte";
  import { createAppSettingsStore } from "../settings/appSettingsStore.svelte";
  import SettingsScreen from "../settings/SettingsScreen.svelte";
  import { createSettingsStore } from "../settings/settingsStore.svelte";
  import type { SettingsPage, SettingsSection } from "../settings/settingsTexts";
  import DeletePaperDialog from "./DeletePaperDialog.svelte";
  import DropZone from "./DropZone.svelte";
  import ImportReferencesDialog from "./ImportReferencesDialog.svelte";
  import { addCloseSaver } from "../lib/closing";
  import LibrarySwitcher from "./LibrarySwitcher.svelte";
  import PaperList from "./PaperList.svelte";
  import { BACK_TO_PDF, HIDE_LIST, SHOW_LIST, SPOKEN } from "./paperListTexts";
  import RenumberLinksDialog from "./RenumberLinksDialog.svelte";
  import RestoreBackupDialog from "./RestoreBackupDialog.svelte";
  import { focusRegion, readShortcut, type Shortcut } from "./shortcuts";

  interface Props {
    library: LibrarySummary;
    onswitch: (library: LibrarySummary) => void;
    onshowall: () => void;
  }

  let { library, onswitch, onshowall }: Props = $props();

  const problem = $derived(library.problem ? LIBRARY_PROBLEMS[library.problem] : null);
  // Set for every opened library (T-10).
  const session = $derived(library.session ?? -1);

  let papers = $state<PaperListItem[] | null>(null);
  let importing = $state(false);
  /** The paper open in the reader. */
  let selected = $state<string | null>(null);
  const selectedPaper = $derived(papers?.find((paper) => paper.id === selected));
  /** Shared by the reader and the Highlights tab. */
  const highlights = createHighlightStore({ onchanged: () => refresh() });
  /** The user's last decision, read aloud once (Brief Section 10). */
  let announcement = $state("");
  const decisions = createDecisionStore({
    ondecided: (decision) => (announcement = SPOKEN[decision]),
    // The list shows the decision and reason too.
    onsaved: () => refresh(),
    onmetadatasaved: () => refresh(),
    onrenumbered: (from, to) => offerRenumber(from, to),
  });
  /** Changed reference numbers whose note links the user is asked about, oldest first. */
  let offers = $state.raw<{ from: number; to: number; count: number }[]>([]);
  let renumbering = $state(false);
  const settings = createSettingsStore(() => session);
  const appSettings = createAppSettingsStore();
  /** The Settings section on screen; null while the workspace is shown. */
  let settingsSection = $state<SettingsPage | null>(null);
  /** What had the focus when Settings opened. */
  let settingsOpener: HTMLElement | null = null;
  /** The counts in the top bar (FR-04.5). */
  let summary = $state.raw<Summary | null>(null);
  let summaryRequest = 0;
  /** The right panel's tab; it stays when another paper is opened. */
  let tab = $state<"decision" | "highlights">("decision");
  const TABS = [
    { value: "decision", label: "Decision" },
    { value: "highlights", label: "Highlights" },
  ] as const;

  $effect(() => {
    const id = selected;
    // So that the same decision on the next paper is read again.
    announcement = "";
    untrack(() => (id === null ? decisions.close() : decisions.open(session, id)));
  });
  /** The paper in the "Delete paper?" dialog. */
  let confirming = $state<PaperListItem | null>(null);
  let deleting = $state(false);
  let importingReferences = $state(false);

  // ---- Layout (Brief Section 9) ----

  /** Below 1100 px: the stacked layout. */
  let compact = $state(false);
  /** The paper list is hidden in the wide layout; remembered (FR-08.5). */
  let listHidden = $state(false);
  /** The user's choice wins over a stored one that arrives late. */
  let listChosen = false;
  /** The drawer of the stacked layout; closed at first and not remembered. */
  let drawerOpen = $state(false);
  const listShown = $derived(compact ? drawerOpen : !listHidden);
  let scroller = $state<HTMLElement>();
  let panel = $state<HTMLElement>();
  let reading = $state<HTMLElement>();
  let toggle = $state<HTMLElement>();
  let top = $state<HTMLElement>();
  let list = $state<HTMLElement>();

  async function toggleList() {
    // The focus must not stay in a list that goes away.
    const wasInside = list?.contains(document.activeElement) ?? false;
    if (compact) {
      drawerOpen = !drawerOpen;
    } else {
      listChosen = true;
      listHidden = !listHidden;
      setLeftHidden(listHidden)?.catch((failure) =>
        console.error("The paper list setting was not saved", failure),
      );
    }
    await tick();
    if (!listShown && wasInside) toggle?.querySelector("button")?.focus();
    // The drawer covers the screen, so the keyboard goes into it (Esc closes it).
    if (compact && drawerOpen) {
      (list?.querySelector<HTMLElement>('[aria-current="true"]') ?? list?.querySelector("button"))?.focus();
    }
  }

  function closeDrawer() {
    drawerOpen = false;
    toggle?.querySelector("button")?.focus();
  }

  function selectPaper(id: string) {
    selected = id;
    // The drawer covers the reader, which now shows this paper.
    if (drawerOpen) closeDrawer();
  }

  /** "Details ↓": to the tabs below the reader. */
  function showDetails() {
    panel?.scrollIntoView?.();
    panel?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }

  /** "↑ Back to PDF". */
  function backToPdf() {
    if (scroller) scroller.scrollTop = 0;
    reading?.querySelector<HTMLElement>(".bar button")?.focus();
  }

  // ---- Keyboard (Brief Section 10) ----

  async function stepPaper(step: -1 | 1) {
    if (!papers?.length) return;
    const at = papers.findIndex((paper) => paper.id === selected);
    // With no paper open, down starts at the first and up at the last.
    const next = at < 0 ? (step > 0 ? 0 : papers.length - 1) : at + step;
    const paper = papers[next];
    if (!paper) return;
    selected = paper.id;
    if (compact && scroller) scroller.scrollTop = 0;
    await tick();
    list?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" });
  }

  async function runShortcut(shortcut: Shortcut) {
    switch (shortcut.kind) {
      case "upload":
        if (!problem?.readOnly) await upload();
        break;
      case "toggle-list":
        await toggleList();
        break;
      case "paper":
        await stepPaper(shortcut.step);
        break;
      case "decide":
        // Only the user's own key press, and only for the paper that is on screen.
        if (problem?.readOnly || selected === null) return;
        if (decisions.status !== "ready" || decisions.paperId !== selected) return;
        // So that the change is always seen.
        tab = "decision";
        await decisions.decide(shortcut.decision);
        break;
      case "tab":
        if (!selectedPaper) return;
        tab = shortcut.tab;
        await tick();
        showDetails();
        break;
      case "settings":
        openSettings();
        break;
      case "region":
        focusRegion(
          [
            { element: top },
            { element: list, first: '[aria-current="true"]' },
            { element: reading },
            { element: panel, first: '[role="tab"][aria-selected="true"]' },
          ],
          shortcut.backwards,
        );
        break;
    }
  }

  function onkeydown(event: KeyboardEvent) {
    // Settings covers the workspace.
    const shortcut = settingsSection === null ? readShortcut(event) : null;
    // The web view has keys of its own here, e.g. Ctrl+U.
    if (shortcut || (event.ctrlKey && !event.altKey && event.key.toLowerCase() === "u")) {
      event.preventDefault();
    }
    if (shortcut) runShortcut(shortcut);
  }

  // A highlight chosen below the reader is shown in the PDF above (FR-03.4).
  $effect(() => {
    if (highlights.jump && scroller && untrack(() => compact)) scroller.scrollTop = 0;
  });

  const reasonCode = $derived.by(() => {
    const screening = decisions.screening;
    if (screening?.decision !== "exclude") return null;
    return decisions.reasons.find((each) => each.id === screening.exclusionReasonId)?.code ?? null;
  });

  onMount(() => {
    const query = window.matchMedia?.("(max-width: 1099.98px)");
    if (!query) return;
    const follow = () => {
      compact = query.matches;
      drawerOpen = false;
      // The wide layout does not scroll as a whole.
      if (!compact && scroller) scroller.scrollTop = 0;
    };
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  });

  onMount(async () => {
    try {
      const stored = await getLeftHidden();
      if (!listChosen) listHidden = stored === true;
    } catch (failure) {
      console.error("The paper list setting could not be read", failure);
    }
  });

  /** Open toasts with a question or "Try again"; they belong to this library only. */
  const questions: number[] = [];

  /** Everything typed is saved; false when something could not be. */
  async function saveAll(): Promise<boolean> {
    await Promise.all([decisions.settle(), highlights.settle(), settings.flush()]);
    return !(decisions.saveFailed || highlights.saveFailed || settings.failed || appSettings.failed);
  }

  // Before the window closes (T-55).
  const stopCloseSaver = addCloseSaver(saveAll);

  onMount(() => {
    refresh();
    refreshHasTags();
    // The background extraction reports each finished paper (FR-01.6).
    const stop = onPaperTextChanged((changed) => {
      if (changed === session) refresh();
    });
    stop.catch(() => {});
    return () => {
      highlights.flush();
      decisions.dispose();
      settings.dispose();
      appSettings.dispose();
      stopCloseSaver();
      questions.forEach(dismissToast);
      stop.then((unlisten) => unlisten()).catch(() => {});
    };
  });

  /** Opens the paper a [#n] link points to (FR-05.5). */
  async function openReference(refNo: number) {
    try {
      const id = await paperForRefNo(session, refNo);
      if (id === null) showToast(noPaperMessage(refNo));
      else selected = id;
    } catch (failure) {
      console.error("The link could not be followed", failure);
      showToast(GENERIC_ERROR, "error");
    }
  }

  /** Asks about the note links to a changed number, if any note has one. */
  async function offerRenumber(from: number, to: number) {
    try {
      // The count includes what was just typed in a note.
      await Promise.all([decisions.settle(), highlights.settle()]);
      const count = await countNoteLinks(session, from, to);
      if (count > 0) offers = [...offers, { from, to, count }];
    } catch (failure) {
      console.error("The note links could not be counted", failure);
      showToast(GENERIC_ERROR, "error");
    }
  }

  async function updateLinks(from: number, to: number) {
    // A note saved afterwards would bring back the old link.
    await Promise.all([decisions.settle(), highlights.settle()]);
    try {
      const count = await updateNoteLinks(session, from, to);
      decisions.renumberNotes(from, to);
      highlights.renumberNotes(from, to);
      showToast(updatedMessage(count), "success");
    } catch (failure) {
      console.error("The note links could not be updated", failure);
      const retry = { label: "Try again", onselect: () => updateLinks(from, to) };
      // Belongs to this library: dismissed with its other questions.
      questions.push(showToast(SAVE_ERROR, "error", [retry]));
    }
  }

  async function confirmRenumber() {
    const offer = offers[0];
    if (!offer || renumbering) return;
    renumbering = true;
    try {
      await updateLinks(offer.from, offer.to);
    } finally {
      renumbering = false;
      offers = offers.slice(1);
    }
  }

  let exporting = false;

  /** Whether the library has extraction tags; null while unknown. */
  let hasTags = $state<boolean | null>(null);

  async function refreshHasTags() {
    try {
      const tags = await listExtractionTags(session);
      hasTags = tags ? tags.length > 0 : null;
    } catch (failure) {
      // The export stays possible; it reads the tags itself.
      hasTags = null;
      console.error("The tags could not be read", failure);
    }
  }

  /** Why an export item is disabled, if it is. */
  const noPapers = $derived(papers?.length ? undefined : NOTHING_TO_EXPORT);
  const noExtraction = $derived(noPapers ?? (hasTags === false ? NO_TAGS_TO_EXPORT : undefined));

  /** Writes one export and says how it went; nothing when the user cancels. */
  type Export = () => Promise<void>;

  /** The "is open in another app" toast on screen, if any. */
  let inUseToast: number | null = null;

  /** An export to one file, with "Save as…" when the file is open in another app. */
  function fileExport(
    write: (session: number, suggestedName?: string) => Promise<FileExport | null>,
    withHighlights: boolean,
    suggestedName?: string,
  ): Export {
    return async () => {
      const done = await write(session, suggestedName);
      if (done?.status === "saved") showToast(exportedMessage(done.fileName), "success");
      if (done?.status !== "in_use") return;
      const saveAs = {
        label: SAVE_AS,
        onselect: () =>
          runExport(fileExport(write, withHighlights, done.suggestedName), withHighlights),
      };
      inUseToast = showToast(fileInUseMessage(done.fileName), "error", [saveAs]);
      // Belongs to this library: dismissed with its other questions.
      questions.push(inUseToast);
    };
  }

  /** A CSV file is only written with the separator that Settings shows. */
  function csv(write: typeof exportDecisions): typeof exportDecisions {
    return async (...args) => {
      await appSettings.flush();
      if (appSettings.delimiterFailed) throw new Error("The CSV separator was not saved");
      return write(...args);
    };
  }

  const markdownExport: Export = async () => {
    const done = await exportMarkdown(session);
    if (done) showToast(exportedFilesMessage(done.fileCount, done.folderName), "success");
  };

  async function runExport(write: Export, withHighlights: boolean) {
    if (exporting) return;
    exporting = true;
    // A new export replaces the question about the last one.
    if (inUseToast !== null) dismissToast(inUseToast);
    inUseToast = null;
    try {
      // The file holds what is on screen, so everything typed is saved first.
      await Promise.all([decisions.settle(), highlights.settle(), settings.flush()]);
      const unsavedHighlight = withHighlights && highlights.saveFailed;
      if (decisions.saveFailed || settings.failed || unsavedHighlight) {
        showToast(SAVE_ERROR, "error");
        return;
      }
      await write();
    } catch (failure) {
      console.error("The export failed", failure);
      showToast(SAVE_ERROR, "error");
    } finally {
      exporting = false;
    }
  }

  /** A backup waiting for "Restore" in O-06 (FR-07.2). */
  let restoring = $state.raw<{ path: string; preview: RestorePreview } | null>(null);
  let restoreBusy = $state(false);

  /** "Restore from backup…": choose a file, then ask if it replaces anything. */
  async function startRestore() {
    // Shares the flag with the exports, so the two never run at once.
    if (exporting) return;
    exporting = true;
    try {
      // What is typed is saved first, so that it cannot be saved over the backup later.
      await Promise.all([decisions.settle(), highlights.settle(), settings.flush()]);
      if (decisions.saveFailed || highlights.saveFailed || settings.failed) {
        showToast(SAVE_ERROR, "error");
        return;
      }
      const file = await pickBackup();
      if (!file) return;
      const preview = await checkRestore(session, file.path);
      if (preview.papersAfter > PAPER_LIMIT) {
        showToast(overLimitMessage(preview.papersAfter), "error");
      } else if (preview.replacedPapers + preview.replacedHighlights > 0) {
        restoring = { path: file.path, preview };
      } else {
        await finishRestore(file.path, preview);
      }
    } catch (failure) {
      console.error("The backup could not be read", failure);
      showToast(backupErrorMessage(failure, GENERIC_ERROR), "error");
    } finally {
      exporting = false;
    }
  }

  async function finishRestore(path: string, preview: RestorePreview) {
    let report;
    try {
      report = await restoreBackup(session, path);
    } catch (failure) {
      console.error("The backup could not be restored", failure);
      const overLimit = (failure as Partial<LibraryError> | null)?.code === "over_limit";
      showToast(
        overLimit ? overLimitMessage(preview.papersAfter) : backupErrorMessage(failure, SAVE_ERROR),
        "error",
      );
      return;
    }
    showToast(restoredMessage(report), "success");
    try {
      // Opening the library again mounts every screen afresh with what was restored.
      onswitch(await openLibrary(library.id));
    } catch (failure) {
      showToast(libraryErrorMessage(failure, "load"), "error");
    }
  }

  async function confirmRestore() {
    const pending = restoring;
    if (!pending || restoreBusy) return;
    restoreBusy = true;
    try {
      await finishRestore(pending.path, pending.preview);
    } finally {
      restoreBusy = false;
      restoring = null;
    }
  }

  function openSettings(section: SettingsSection = "questions") {
    settingsOpener = document.activeElement as HTMLElement | null;
    // A text selection would keep the highlight popover and its keys open.
    window.getSelection()?.removeAllRanges();
    highlights.flush();
    decisions.flush();
    settingsSection = section;
  }

  async function closeSettings() {
    settingsSection = null;
    await tick();
    settingsOpener?.focus();
    // The lists the workspace shows are read again once everything is saved.
    await settings.flush();
    await Promise.all([
      decisions.refreshReasons(),
      highlights.refreshTags(),
      highlights.refreshCategories(),
      refreshHasTags(),
      // Also the reason codes of the list.
      refresh(),
    ]);
  }

  /** Only the answer to the latest request counts, so an older one cannot win. */
  async function refreshSummary() {
    const request = ++summaryRequest;
    try {
      const counts = await getSummary(session);
      if (request === summaryRequest) summary = counts ?? null;
    } catch (failure) {
      if (request !== summaryRequest) return;
      // Old numbers would be wrong, so none are shown.
      summary = null;
      console.error("The summary could not be read", failure);
    }
  }

  let listRequest = 0;

  /** Reads the list and the summary again; an older answer never wins. */
  async function refresh() {
    refreshSummary();
    const request = ++listRequest;
    try {
      const listed = await listPapers(session);
      if (request === listRequest) papers = listed;
    } catch (failure) {
      if (request === listRequest) showToast(libraryErrorMessage(failure, "load"), "error");
    }
  }

  function showPage(paperId: string, page: number) {
    papers = papers?.map((paper) => (paper.id === paperId ? { ...paper, lastPage: page } : paper)) ?? null;
  }

  async function importPaths(paths: string[]) {
    if (paths.length === 0 || importing) return;
    if (problem?.readOnly) {
      showToast(problem.message, "error");
      return;
    }
    importing = true;
    try {
      await runImport(paths, false);
    } finally {
      importing = false;
    }
  }

  async function runImport(paths: string[], allowIdentical: boolean) {
    try {
      const report = await importPdfs(session, paths, allowIdentical);
      // Only the files that could not be saved are tried again (PRD Section 8).
      const failed = report.files.filter((file) => file.outcome === "write_failed").map((file) => file.path);
      for (const { message, tone, retry } of importMessages(report)) {
        if (retry) offerRetry(message, failed, allowIdentical);
        else showToast(message, tone);
      }
      for (const file of report.files) {
        if (file.outcome === "identical" && file.identicalTo !== null) {
          ask(file.path, file.identicalTo);
        }
      }
      await refresh();
    } catch (failure) {
      const message = libraryErrorMessage(failure, "create");
      // Nothing was saved; the same files can be tried again.
      if (message === SAVE_ERROR) offerRetry(message, paths, allowIdentical);
      else showToast(message, "error");
    }
  }

  /** "Couldn't save…" + "Try again", which imports the same files once more. */
  function offerRetry(message: string, paths: string[], allowIdentical: boolean) {
    // Never dropped while another import runs: the Rust side handles one at a time.
    const retry = { label: "Try again", onselect: () => runImport(paths, allowIdentical) };
    // Belongs to this library: dismissed with its other questions.
    questions.push(showToast(message, "error", [retry]));
  }

  function ask(path: string, existing: string) {
    const id = showToast(identicalMessage(existing), "neutral", [
      // Not blocked by a running import: the Rust side handles one at a time.
      { label: ADD_ANYWAY, onselect: () => runImport([path], true) },
      { label: SKIP, onselect: () => {} },
    ]);
    questions.push(id);
  }

  async function confirmDelete() {
    const paper = confirming;
    if (!paper || deleting) return;
    deleting = true;
    try {
      await deletePaper(session, paper.id);
      decisions.forget(paper.id);
      if (selected === paper.id) selected = null;
      await refresh();
    } catch (failure) {
      showToast(libraryErrorMessage(failure, "remove"), "error");
    } finally {
      deleting = false;
      confirming = null;
    }
  }

  async function upload() {
    if (importing) return;
    try {
      await importPaths(await pickPdfs());
    } catch (failure) {
      showToast(libraryErrorMessage(failure, "load"), "error");
    }
  }
  const exportItems = $derived<MenuItem[]>([
    {
      label: DECISIONS_ITEM,
      disabled: noPapers !== undefined,
      hint: noPapers,
      onselect: () => runExport(fileExport(csv(exportDecisions), false), false),
    },
    {
      label: EXTRACTION_ITEM,
      disabled: noExtraction !== undefined,
      hint: noExtraction,
      onselect: () => runExport(fileExport(csv(exportExtraction), true), true),
    },
    {
      label: MARKDOWN_ITEM,
      disabled: noPapers !== undefined,
      hint: noPapers,
      onselect: () => runExport(markdownExport, true),
    },
    { separator: true },
    // Also without papers: the criteria and tags are worth keeping.
    { label: BACKUP_ITEM, onselect: () => runExport(fileExport(exportBackup, true), true) },
    { label: RESTORE_ITEM, disabled: problem?.readOnly, onselect: startRestore },
  ]);
</script>

<svelte:window {onkeydown} />

{#snippet uploadButton()}
  <Button
    variant="primary"
    icon="upload"
    loading={importing}
    disabled={problem?.readOnly}
    onclick={upload}
  >
    Upload PDF
  </Button>
{/snippet}

<div class="workspace" class:compact inert={settingsSection !== null}>
  <p class="spoken" aria-live="polite">{announcement}</p>

  <header bind:this={top}>
    <div class="start">
      <span bind:this={toggle}>
        <IconButton
          icon="panel"
          label={listShown ? HIDE_LIST : SHOW_LIST}
          aria-expanded={listShown}
          aria-controls="paper-list"
          aria-keyshortcuts="Control+B"
          onclick={toggleList}
        />
      </span>
      <LibrarySwitcher current={library} {onswitch} {onshowall} beforeswitch={() => saveAll().then(() => {})} />
    </div>
    {#if summary}<SummaryBar {summary} {compact} />{/if}
    <div class="actions">
      {#if compact}
        <IconButton
          icon="upload"
          label="Upload PDF"
          disabled={problem?.readOnly || importing}
          onclick={upload}
        />
        <IconButton
          icon="import"
          label="Import references"
          disabled={problem?.readOnly}
          onclick={() => (importingReferences = true)}
        />
      {:else}
        {@render uploadButton()}
        <Button disabled={problem?.readOnly} onclick={() => (importingReferences = true)}>
          Import references
        </Button>
      {/if}
      <Menu
        label="Export"
        icon={compact ? "download" : undefined}
        iconOnly={compact}
        align="end"
        disabled={papers === null}
        items={exportItems}
      />
      <IconButton
        icon="settings"
        label="Settings"
        aria-keyshortcuts="Control+,"
        onclick={() => openSettings()}
      />
    </div>
  </header>

  <!-- Above the panels, so that they are seen also when the paper list is hidden. -->
  <div class="notices">
    {#if problem?.readOnly}
      <InlineBanner tone="warning" title={problem.message} />
    {/if}
    {#if library.cloudSynced}
      <InlineBanner tone="warning" title={CLOUD_WARNING} />
    {/if}
  </div>

  <div class="frame" class:no-list={!listShown}>
    {#if compact && drawerOpen}
      <!-- A click next to the drawer closes it; the keyboard has Esc and the toggle. -->
      <div class="scrim" role="presentation" onclick={closeDrawer}></div>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <nav
      bind:this={list}
      id="paper-list"
      aria-label="Papers"
      hidden={!listShown}
      onkeydown={(event) => {
        if (!compact || event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        closeDrawer();
      }}
    >
      <h1>{libraryTitle(library)}</h1>
      {#if papers !== null && papers.length > 0}
        <PaperList {papers} {selected} onselect={selectPaper} />
      {/if}
    </nav>

    <!-- Behind the open drawer nothing can be reached. -->
    <div
      class="content"
      class:with-panel={selectedPaper}
      inert={compact && drawerOpen}
      bind:this={scroller}
    >
      <div class="reading" bind:this={reading}>
        <main>
          {#if papers === null}
            <!-- Loading: the list is short and local, so nothing is shown meanwhile. -->
          {:else if papers.length === 0}
            <EmptyState title="No papers yet.">
              {#snippet action()}
                <div class="empty-action">
                  {@render uploadButton()}
                  {#if !problem?.readOnly}<span>or drop PDF files here</span>{/if}
                </div>
              {/snippet}
            </EmptyState>
          {:else}
            <Reader
              {session}
              paperId={selected}
              readOnly={problem?.readOnly ?? false}
              onattached={refresh}
              onpagesaved={showPage}
              store={highlights}
            />
          {/if}
        </main>
        {#if compact && selectedPaper}
          <DetailsBar
            decision={decisions.screening?.decision ?? null}
            {reasonCode}
            highlights={highlights.status === "ready" ? highlights.highlights.length : null}
            ondetails={showDetails}
          />
        {/if}
      </div>

      {#if selectedPaper}
        <aside bind:this={panel}>
          {#if compact}
            <div class="back"><Button variant="ghost" onclick={backToPdf}>{BACK_TO_PDF}</Button></div>
          {/if}
          <TabBar tabs={TABS} bind:value={tab} prefix="paper" />
          <div
            class="tab-panel"
            role="tabpanel"
            id={tabPanelId("paper")}
            aria-labelledby={tabId("paper", tab)}
          >
            {#if tab === "decision"}
              <DecisionPanel
                store={decisions}
                name={selectedPaper.fileName ?? selectedPaper.title}
                readOnly={problem?.readOnly ?? false}
                ondelete={() => (confirming = selectedPaper)}
                onsettings={() => openSettings("exclusion")}
                onopenref={openReference}
              />
            {:else}
              <HighlightsPanel
                store={highlights}
                readOnly={problem?.readOnly ?? false}
                onsettings={() => openSettings("tag")}
                onopenref={openReference}
              />
            {/if}
          </div>
        </aside>
      {/if}
    </div>
  </div>
</div>

{#if confirming}
  <DeletePaperDialog
    name={confirming.fileName ?? confirming.title}
    busy={deleting}
    onconfirm={confirmDelete}
    onclose={() => (confirming = null)}
  />
{/if}

{#if offers[0]}
  <RenumberLinksDialog
    {...offers[0]}
    busy={renumbering}
    onconfirm={confirmRenumber}
    onclose={() => (offers = offers.slice(1))}
  />
{/if}

{#if restoring}
  <RestoreBackupDialog
    preview={restoring.preview}
    busy={restoreBusy}
    onconfirm={confirmRestore}
    onclose={() => (restoring = null)}
  />
{/if}

{#if importingReferences}
  <ImportReferencesDialog
    {session}
    onclose={() => {
      importingReferences = false;
      decisions.refreshReferences();
    }}
  />
{/if}

{#if settingsSection !== null}
  <SettingsScreen
    store={settings}
    app={appSettings}
    bind:section={settingsSection}
    readOnly={problem?.readOnly ?? false}
    notice={problem?.message}
    onclose={closeSettings}
  />
{:else}
  <DropZone ondrop={importPaths} />
{/if}

<style>
  .workspace {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    height: 100vh;
  }

  /* Read by screen readers only; out of the grid. */
  .spoken {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-3);
    padding: var(--space-2) var(--panel-padding);
    border-bottom: 1px solid var(--border-subtle);
  }

  .start,
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .notices {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .frame {
    position: relative;
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
  }

  .frame.no-list {
    grid-template-columns: minmax(0, 1fr);
  }

  nav {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    padding: var(--space-4) var(--panel-padding);
    overflow-y: auto;
    border-right: 1px solid var(--border-subtle);
    background: var(--surface-panel);
  }

  nav[hidden] {
    display: none;
  }

  .content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }

  .content.with-panel {
    grid-template-columns: minmax(0, 1fr) 380px;
  }

  .reading {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  main {
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--border-subtle);
    background: var(--surface-panel);
  }

  .tab-panel {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  @media (min-width: 1440px) {
    .frame {
      grid-template-columns: 280px minmax(0, 1fr);
    }

    .frame.no-list {
      grid-template-columns: minmax(0, 1fr);
    }

    .content.with-panel {
      grid-template-columns: minmax(0, 1fr) 420px;
    }
  }

  /* Stacked (below 1100 px): one column that scrolls down to the tabs. */
  .compact .frame {
    grid-template-columns: minmax(0, 1fr);
  }

  .compact nav {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    /* Below menus, popovers, and toasts; above the reader. */
    z-index: 5;
    width: min(280px, 85vw);
    box-shadow: var(--shadow-float);
  }

  .scrim {
    position: absolute;
    inset: 0;
    z-index: 4;
    background: color-mix(in srgb, var(--surface-sunken) 75%, transparent);
  }

  .compact .content {
    display: block;
    overflow-y: auto;
  }

  /* The reader fills the window below the top bar. */
  .compact .reading {
    height: 100%;
  }

  /* As tall as the view, so that "Details ↓" can bring its top to the top. */
  .compact aside {
    min-height: 100%;
    border-top: 1px solid var(--border-subtle);
    border-left: 0;
  }

  .compact .tab-panel {
    width: 100%;
    max-width: 720px;
    margin: 0 auto;
    overflow-y: visible;
  }

  .back {
    padding: var(--space-1) var(--panel-padding) 0;
  }

  h1 {
    margin: 0;
    font: var(--type-display);
    overflow-wrap: anywhere;
  }

  .empty-action {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-secondary);
  }
</style>
