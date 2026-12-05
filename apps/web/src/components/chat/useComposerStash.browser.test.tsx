import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  PromptStashError,
  RuntimeRequestId,
  ThreadId,
  type PromptStashEntry,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  COMPOSER_DRAFT_STORAGE_KEY,
  DraftId,
  hydrateImagesFromPersisted,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { environmentContextRecord } from "../../lib/composerContextRecords";
import { ToastProvider } from "../ui/toast";
import { isMacPlatform } from "../../lib/utils";
import {
  PROMPT_STASH_STORAGE_KEY,
  usePromptStashStore,
  writePromptStashStorageForTest,
} from "../../promptStashStore";
import {
  addPreparingComposerImages,
  countPreparingComposerImages,
  removePreparingComposerImages,
} from "./preparingComposerImages";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { type ComposerStashRow, useComposerStash } from "./useComposerStash";

type StashInput = Parameters<typeof useComposerStash>[0];

const remote = vi.hoisted(() => ({
  available: null as unknown as Atom.Writable<boolean>,
  entries: null as unknown as Atom.Writable<
    ReadonlyArray<{
      entry: PromptStashEntry;
      environmentId: EnvironmentId;
      environmentLabel: string;
    }>
  >,
  save: vi.fn(),
  take: vi.fn(),
}));
vi.mock("../../state/promptStash", () => {
  remote.available = Atom.make(false).pipe(Atom.keepAlive);
  remote.entries = Atom.make<Atom.Type<typeof remote.entries>>([]).pipe(Atom.keepAlive);
  const status = Atom.make((get) => (get(remote.available) ? "supported" : "offline"));
  return {
    promptStashEnvironment: { save: remote.save, take: remote.take },
    promptStashEntriesAtom: remote.entries,
    promptStashSaveAvailableAtom: () => remote.available,
    promptStashStatusAtom: () => status,
    promptStashTakeAvailableAtom: () => remote.available,
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));

function remoteRegistry() {
  const registry = AtomRegistry.make();
  registry.set(remote.available, true);
  return {
    registry,
    [Symbol.dispose]: () => {
      registry.dispose();
      remote.save.mockReset();
      remote.take.mockReset();
    },
  };
}

function Harness({
  input,
  onStash,
}: {
  input: StashInput;
  onStash?: (stash: ReturnType<typeof useComposerStash>) => void;
}) {
  const stash = useComposerStash(input);
  onStash?.(stash);
  return (
    <ComposerStashBadge
      count={stash.stashQueue.length}
      menuOpen={stash.isStashMenuOpen}
      pulseKey={stash.stashPulseKey}
      onToggleMenu={stash.toggleStashMenuStable}
    />
  );
}

it("keeps the draft when stashing while a pasted image is still compressing", async () => {
  const target = DraftId.make("stash-preparing-image");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  addPreparingComposerImages(target, [
    {
      id: "pasted",
      name: "shot.png",
      file: new File(["png"], "shot.png", { type: "image/png" }),
      hidden: false,
    },
  ]);
  using _preparing = {
    [Symbol.dispose]: () => removePreparingComposerImages(target, new Set(["pasted"])),
  };
  const input = stashInput(target, "Describe this screenshot");
  const { promptRef } = input;
  await using _screen = await render(<Harness input={input} />);

  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
    );
  });

  expect(usePromptStashStore.getState().entries).toEqual([]);
  expect(promptRef.current).toBe("Describe this screenshot");
  expect(countPreparingComposerImages(target)).toBe(1);
});

function queuedEditInput(
  target: ReturnType<typeof DraftId.make>,
  promptRef: { current: string },
  editingQueuedMessage?: StashInput["editingQueuedMessage"],
): StashInput {
  const input = stashInput(target, promptRef.current);
  input.promptRef = promptRef;
  input.prompt = promptRef.current;
  return {
    ...input,
    ...(editingQueuedMessage ? { editingQueuedMessage } : {}),
  };
}

function pressStashShortcut() {
  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
  );
}

function stashInput(target: DraftId, prompt: string) {
  const environmentId = EnvironmentId.make("stash-env");
  const promptRef = { current: prompt };
  const input = {
    environmentId,
    composerDraftTarget: target,
    promptRef,
    readAttachmentDraft: () => ({ images: [], files: [] }),
    readTerminalContexts: () => [],
    routeThreadRef: { environmentId, threadId: ThreadId.make("stash-queued-thread") },
    projectSelectionRequired: false,
    pendingUserInputs: [],
    activePendingProgress: null,
    prompt: promptRef.current,
    composerMenuOpen: false,
    isComposerCollapsedMobile: false,
    composerPreviewAnnotations: [],
    composerReviewComments: [],
    composerThreadContexts: [],
    attachmentTargetKey: target,
    isComposerDraftTargetOpen: () => true,
    composerEditorRef: { current: null },
    isRevertingCheckpoint: () => false,
    pendingThreadImportsRef: { current: new Map() },
    setComposerCursor: vi.fn(),
    setComposerTrigger: vi.fn(),
    importContextRecords: () => new Map(),
    expandMobileComposer: vi.fn(),
  } satisfies StashInput;
  return input;
}

it.each(["cleared", "edited", "failure", "full"] as const)(
  "only clears an unchanged draft after the environment confirms the stash (%s)",
  async (outcome) => {
    const target = DraftId.make("stash-environment-save");
    const input = stashInput(target, "Before");
    const store = useComposerDraftStore.getState();
    store.setPrompt(target, "Before");
    using connection = remoteRegistry();
    using _draft = { [Symbol.dispose]: () => store.clearComposerContent(target) };
    const { promise, resolve } = Promise.withResolvers<
      | { _tag: "Success"; value: { evicted: null } }
      | { _tag: "Failure"; cause: Cause.Cause<PromptStashError> }
    >();
    remote.save.mockReturnValue(promise);
    await using _screen = await render(
      <RegistryContext value={connection.registry}>
        <Harness input={input} />
      </RegistryContext>,
    );
    const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
    await act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
      );
    });
    expect(remote.save).toHaveBeenCalledWith({
      environmentId: input.environmentId,
      input: {
        entry: {
          id: expect.any(String),
          createdAt: expect.any(String),
          prompt: "Before",
          attachments: [],
          droppedImageNames: [],
          unreadableImageNames: [],
        },
      },
    });
    expect(input.promptRef.current).toBe("Before");
    await act(async () => {
      if (outcome === "edited") {
        input.promptRef.current = "Edited";
        store.setPrompt(target, "Edited");
      }
      resolve(
        outcome === "failure" || outcome === "full"
          ? {
              _tag: "Failure",
              cause: Cause.fail(
                new PromptStashError({ reason: outcome === "full" ? "full" : "storage" }),
              ),
            }
          : { _tag: "Success", value: { evicted: null } },
      );
      await promise;
    });
    const expected = outcome === "edited" ? "Edited" : outcome === "cleared" ? "" : "Before";
    expect(input.promptRef.current).toBe(expected);
    expect(store.getComposerDraft(target)?.prompt ?? "").toBe(expected);
    expect(usePromptStashStore.getState().entries).toEqual([]);
  },
);

it.each(["restore", "target-changed", "question-opened", "storage-failure", "claim-lost"] as const)(
  "completes the remote claim only after the destination draft is saved (%s)",
  async (outcome) => {
    const target = DraftId.make(`stash-environment-restore-${outcome}`);
    const input = stashInput(target, "Current");
    const store = useComposerDraftStore.getState();
    store.setPrompt(target, "Current");
    const owner = EnvironmentId.make("stash-owner");
    const entry: PromptStashEntry = {
      id: "remote",
      prompt: "Stale drawer prompt",
      createdAt: "2026-10-01T00:00:00.000Z",
      attachments: [],
      droppedImageNames: [],
    };
    const image = {
      id: "screenshot",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1,
      dataUrl: "data:image/png;base64,AQ==",
    };
    const context = environmentContextRecord(owner, "Home");
    const taken = {
      ...entry,
      prompt: "From another device",
      ...(outcome === "restore" ? { attachments: [image], records: [context] } : {}),
    };
    const { promise, resolve } = Promise.withResolvers<
      { _tag: "Success"; value: { entry: PromptStashEntry } } | { _tag: "Failure" }
    >();
    using connection = remoteRegistry();
    let persistedOnSettlement: string | null = null;
    remote.take.mockReturnValueOnce(promise).mockImplementationOnce(() => {
      persistedOnSettlement = localStorage.getItem(COMPOSER_DRAFT_STORAGE_KEY);
      return Promise.resolve({
        _tag: "Success",
        value: { entry: outcome === "restore" ? taken : null },
      });
    });
    using _draft = { [Symbol.dispose]: () => store.clearComposerContent(target) };
    let active = true;
    let restoreStashEntry!: (row: ComposerStashRow) => Promise<void>;
    const view = (pendingUserInputs: StashInput["pendingUserInputs"] = []) => (
      <RegistryContext value={connection.registry}>
        <Harness
          input={{
            ...input,
            pendingUserInputs,
            isComposerDraftTargetOpen: () => active,
            importContextRecords: () => {
              store.addEnvironmentContexts(target, [context], { appendReference: false });
              return new Map();
            },
          }}
          onStash={(next) => (restoreStashEntry = next.restoreStashEntryStable)}
        />
      </RegistryContext>
    );
    await using screen = await render(view());
    let restoring: Promise<void> | undefined;
    await act(() => {
      restoring = restoreStashEntry({ entry, key: "owner-row", environmentId: owner });
    });
    const claim = remote.take.mock.calls[0]?.[0];
    expect(claim).toEqual({
      environmentId: owner,
      input: { _tag: "claim", id: entry.id, claimId: expect.any(String) },
    });
    if (outcome === "target-changed") active = false;
    if (outcome === "question-opened") {
      input.promptRef.current = "Typed answer";
      await screen.rerender(
        view([
          {
            requestId: RuntimeRequestId.make("question-during-stash-restore"),
            createdAt: entry.createdAt,
            responseCapability: "live",
            dismissible: false,
            questions: [],
          },
        ]),
      );
    }
    const setItem = Storage.prototype.setItem;
    using _storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (outcome === "storage-failure" && key === COMPOSER_DRAFT_STORAGE_KEY) {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    });
    await act(async () => {
      resolve(
        outcome === "claim-lost"
          ? { _tag: "Failure" }
          : { _tag: "Success", value: { entry: taken } },
      );
      await restoring;
    });
    expect(remote.take).toHaveBeenCalledTimes(2);
    expect(remote.take).toHaveBeenNthCalledWith(2, {
      environmentId: owner,
      input: { ...claim.input, _tag: outcome === "restore" ? "complete" : "release" },
    });
    expect(remote.save).not.toHaveBeenCalled();
    expect(usePromptStashStore.getState().entries).toEqual([]);
    if (outcome === "restore") {
      expect(input.promptRef.current).toBe("Current\n\nFrom another device");
      expect(
        JSON.parse(persistedOnSettlement ?? "{}").state?.draftsByThreadKey[target],
      ).toMatchObject({
        prompt: "Current\n\nFrom another device",
        attachments: [image],
        environmentContexts: [context],
      });
    } else if (outcome === "question-opened") {
      expect(input.promptRef.current).toBe("Typed answer");
      expect(store.getComposerDraft(target)?.prompt).toBe("Current");
    } else if (outcome === "storage-failure") {
      expect(store.getComposerDraft(target)?.prompt).toBe("Current\n\nFrom another device");
    } else {
      expect(input.promptRef.current).toBe("Current");
      expect(store.getComposerDraft(target)?.prompt).toBe("Current");
    }
  },
);

it("closes the drawer when the last remote entry is removed without reopening on the next push", async () => {
  const target = DraftId.make("stash-remote-badge");
  const input = stashInput(target, "");
  using connection = remoteRegistry();
  let stash!: ReturnType<typeof useComposerStash>;
  await using screen = await render(
    <RegistryContext value={connection.registry}>
      <Harness input={input} onStash={(next) => (stash = next)} />
    </RegistryContext>,
  );
  const badge = screen.getByRole("button", { name: /^Stashed prompts/ });
  const published = {
    entry: {
      id: "remote",
      prompt: "From another device",
      createdAt: "2026-10-01T00:00:00.000Z",
      attachments: [],
      droppedImageNames: [],
    },
    environmentId: input.environmentId,
    environmentLabel: "Home",
  };
  await act(stash.toggleStashMenuStable);
  await expect.element(badge).not.toBeInTheDocument();
  await act(() => connection.registry.set(remote.entries, [published]));
  await expect.element(badge).toHaveAttribute("aria-expanded", "false");
  await act(stash.toggleStashMenuStable);
  await expect.element(badge).toHaveAttribute("aria-expanded", "true");
  await act(() => connection.registry.set(remote.entries, []));
  await expect.element(badge).not.toBeInTheDocument();
  await act(() => connection.registry.set(remote.entries, [published]));
  await expect.element(badge).toHaveAttribute("aria-expanded", "false");
});

it("restores a stashed code fragment with its first-line indentation", async () => {
  const target = DraftId.make("stash-leading-indent");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  const original = '    if ready:\n        print("go")';
  const promptRef = { current: original };
  await using _screen = await render(<Harness input={queuedEditInput(target, promptRef)} />);

  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([original]);
  });
  expect(promptRef.current).toBe("");

  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  expect(promptRef.current).toBe(original);
});

function RestoreHarness({ input }: { input: StashInput }) {
  const { restoreStashEntryStable, stashQueue } = useComposerStash(input);
  return (
    <button type="button" onClick={() => void restoreStashEntryStable(stashQueue[0]!)}>
      Restore
    </button>
  );
}

it("keeps a stashed prompt in the stash until its images finish saving", async () => {
  const target = DraftId.make("stash-restore-while-saving");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  const [screenshot] = hydrateImagesFromPersisted([
    {
      id: "stashed-screenshot",
      name: "screenshot.png",
      mimeType: "image/png",
      sizeBytes: 68,
      dataUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    },
  ]);
  const read = FileReader.prototype.readAsDataURL;
  const held = Promise.withResolvers<() => void>();
  FileReader.prototype.readAsDataURL = function (blob) {
    FileReader.prototype.readAsDataURL = read;
    held.resolve(() => read.call(this, blob));
  };
  using _reader = {
    [Symbol.dispose]: () => {
      FileReader.prototype.readAsDataURL = read;
    },
  };
  const promptRef = { current: "Look at this screenshot" };
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness
        input={{
          ...queuedEditInput(target, promptRef),
          readAttachmentDraft: () => ({ images: [screenshot!], files: [] }),
        }}
      />
    </ToastProvider>,
  );

  await act(pressStashShortcut);
  const finishReading = await held.promise;
  expect(promptRef.current).toBe("");

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  expect(usePromptStashStore.getState().entries.map((stashed) => stashed.prompt)).toEqual([
    "Look at this screenshot",
  ]);
  expect(promptRef.current).toBe("");
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("Restore this prompt once its images are saved.");
  });

  finishReading();
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries[0]?.attachments.map((image) => image.id)).toEqual(
      ["stashed-screenshot"],
    );
  });
  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  expect(promptRef.current).toBe("Look at this screenshot");
  expect(
    useComposerDraftStore
      .getState()
      .getComposerDraft(target)
      ?.images.map((image) => image.id),
  ).toEqual(["stashed-screenshot"]);
});

it("leaves the composer draft alone on Mod+S while a file editor outside the composer has focus", async () => {
  const target = DraftId.make("stash-outside-editor");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  const promptRef = { current: "Draft in composer" };
  await using screen = await render(<Harness input={queuedEditInput(target, promptRef)} />);
  // The file editor is a contenteditable inside a shadow root, so its key events target the host.
  const host = document.createElement("diffs-container");
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  host.attachShadow({ mode: "open" }).append(editor);
  screen.container.append(host);
  editor.focus();

  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const event = new KeyboardEvent("keydown", {
    key: "s",
    ...mod,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  await act(() => {
    editor.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);

  promptRef.current = "Draft stashed from the composer";
  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([
      "Draft stashed from the composer",
    ]);
  });
});
