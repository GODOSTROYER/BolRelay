import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  FileText,
  History,
  Info,
  Languages,
  Laptop,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  Mic,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Settings2,
  Trash2,
  UnlockKeyhole,
  Upload,
  X,
} from 'lucide-react';
import {
  acknowledgeSourceReview,
  clarificationField,
  compareHandover,
  completeShortAnswer,
  confirmItem,
  createDemoHandover,
  createHandover,
  CROSS_LANGUAGE_DEMO,
  DEMO_TRANSCRIPTS,
  pendingSourceReviewItemIds,
  recordReadback,
  releaseItem,
  reviseItem,
  restoreHandover,
  setParticipantLanguage,
  stampInterpretation,
  submitReadback,
  type CreateHandoverInput,
  type HandoverItem,
  type HandoverState,
  type ItemPatch,
  type Language,
  type ParsedTranscript,
  type ParticipantRole,
} from './domain';
import { analyzeTranscript, getCapabilities, type Capabilities } from './lib/api';
import {
  downloadStoredWorkspace,
  hasNewerSavedWorkspace,
  importWorkspaceBackup,
  readWorkspace,
  resetSavedWorkspace,
  removeAudio,
  restoreWorkspaceBackup,
  saveAudio,
  STALE_WORKSPACE_MESSAGE,
  STORAGE_KEY,
  writeWorkspace,
} from './lib/persistence';
import { exportHandover, importHandover, printHandover } from './lib/export';
import { ActionBoard, describeItem } from './components/ActionBoard';
import { ActivityFeed } from './components/ActivityFeed';
import { ComparisonPanel } from './components/ComparisonPanel';
import { DemoGuide } from './components/DemoGuide';
import { ItemEditor, NewHandover } from './components/ItemEditor';
import { Modal, publishDialogNotice } from './components/Modal';
import { VoiceComposer } from './components/VoiceComposer';
import { VakyaMark } from './components/VakyaMark';
import { SpokenHandover, type SpokenHandoverDraft } from './components/SpokenHandover';
import { RecipientGuide } from './components/RecipientGuide';
import { PhoneHandoverPanel } from './components/PhoneHandoverPanel';
import { instructionKey } from './phone/types';
import { crossLanguageExampleLabel, currentQuestion, ui, unitLabel } from './lib/language';
import type { CapturedAudio } from './hooks/useVoiceCapture';
import { stopSpeechOutput } from './hooks/useSpeechOutput';
import './styles.css';
import './workspace.css';

type Dialog =
  | { kind: 'new' }
  | { kind: 'new-manual' }
  | { kind: 'restore-workspace'; raw: string; count: number }
  | { kind: 'edit'; item: HandoverItem }
  | { kind: 'release'; item: HandoverItem }
  | { kind: 'instructions'; parsed: ParsedTranscript; targetId: string }
  | { kind: 'settings' }
  | { kind: 'reset' }
  | { kind: 'delete' }
  | null;
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Your handover is unchanged.';
/** Shown inside an open dialog, whose backdrop covers the page's own notice. */
const STALE_DIALOG_MESSAGE =
  'Another tab saved newer work, so nothing in this dialog is saved yet. Choose “Reload latest”: what you entered here stays in this dialog, then try again.';

/** A synthetic example, opened with the incoming worker's mistaken read-back already checked. */
function exampleHandover(outgoing: Language = 'en-IN', incoming: Language = outgoing) {
  const example = createDemoHandover(outgoing, incoming);
  return submitReadback(example, DEMO_TRANSCRIPTS[incoming].mistaken);
}

function initialWorkspace() {
  const saved = readWorkspace();
  if (saved.handovers.length) return saved;
  const example = exampleHandover();
  return { handovers: [example], activeId: example.id, warning: saved.warning };
}

export default function App() {
  const [initial] = useState(initialWorkspace);
  const [handovers, setHandovers] = useState(initial.handovers);
  const [activeId, setActiveId] = useState(initial.activeId ?? initial.handovers[0]!.id);
  const [storageWarning, setStorageWarning] = useState(initial.warning);
  const [savingBlocked, setSavingBlocked] = useState(!!initial.warning);
  // Another tab saved newer work: edits and saves stay blocked until an explicit reload.
  const [staleWorkspace, setStaleWorkspace] = useState(false);
  const staleRef = useRef(false);
  staleRef.current = staleWorkspace;
  // True until this tab first saves after loading. Newer saved data found by
  // then is adopted quietly: nothing was done here yet, and two tabs opened
  // together that both recheck the same saved work must not pause each other.
  const pristineRef = useRef(!initial.warning);
  const [role, setRole] = useState<ParticipantRole>('incoming');
  const [language, setLanguage] = useState<Language>('en-IN');
  const [incomingText, setIncomingText] = useState('');
  const [outgoingText, setOutgoingText] = useState('');
  const [scope, setScope] = useState<string | null>(null);
  const [guided, setGuided] = useState(false);
  const [pendingAudio, setPendingAudio] = useState<CapturedAudio | null>(null);
  const [captureRevision, setCaptureRevision] = useState(0);
  const [view, setView] = useState<'handover' | 'activity'>('handover');
  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    // A new view has a new reading position. Run after the navigation drawer's
    // focus restoration, so keyboard users land on the view they requested.
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      document
        .getElementById(view === 'activity' ? 'activity-heading' : 'handover-heading')
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);
  const [channel, setChannel] = useState<'board' | 'phone'>('board');
  const [dialog, setDialog] = useState<Dialog>(null);
  // Why the last action in the open dialog failed (the page banner is covered).
  const [dialogError, setDialogError] = useState('');
  const [dialogAttempt, setDialogAttempt] = useState(0);
  // The spoken new-handover dialog's typed text, kept while it is closed.
  const spokenDraftRef = useRef<SpokenHandoverDraft | undefined>(undefined);
  const keepSpokenDraft = useCallback((draft: SpokenHandoverDraft) => {
    spokenDraftRef.current = draft;
  }, []);
  const [mobileNav, setMobileNav] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'local' | 'model'>('local');
  const [accessToken, setAccessToken] = useState('');
  const [capabilities, setCapabilities] = useState<Capabilities>({
    modelConfigured: false,
    modelName: null,
    requiresToken: false,
  });
  const importInput = useRef<HTMLInputElement>(null);
  const workspaceImportInput = useRef<HTMLInputElement>(null);
  const navigationPanel = useRef<HTMLElement>(null);
  const workspaceRef = useRef(handovers);
  workspaceRef.current = handovers;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  // Set by "Reload latest" when it has to switch handovers: typed text survives.
  const keepDraftsRef = useRef(false);
  const active = handovers.find((handover) => handover.id === activeId) ?? handovers[0]!;
  const comparisons = useMemo(() => compareHandover(active), [active]);
  const isDemo = active.id.startsWith('demo-');
  const complete = comparisons.length > 0 && comparisons.every((result) => result.confirmed);
  const latestCheckedReply = [...active.utterances]
    .reverse()
    .find((utterance) => utterance.role === 'incoming');
  const draftUnchecked =
    role === 'incoming' &&
    incomingText.trim().length > 0 &&
    incomingText.trim() !== (latestCheckedReply?.text.trim() ?? '');
  // Keep the exact clarification beside the reply in both workspace views.
  const scopedItem =
    role === 'incoming' && scope ? active.items.find((item) => item.id === scope) : undefined;
  const scopedComparison = comparisons.find((result) => result.itemId === scopedItem?.id);
  const scopeQuestion =
    scopedItem && scopedComparison
      ? currentQuestion(active, scopedItem, scopedComparison, language)
      : undefined;
  const matches =
    comparisons.length > 0 &&
    comparisons.every((result) => result.status === 'agreement' && !result.stale);
  const closeDialog = useCallback(() => setDialog(null), []);
  const [replaceNewer, setReplaceNewer] = useState(false);
  const restoreOverNewer =
    dialog?.kind === 'restore-workspace' && (staleWorkspace || hasNewerSavedWorkspace());
  /** Reports a failed action on the page and in the open dialog. */
  const fail = (message: string) => {
    setError(message);
    setDialogError(message);
    setDialogAttempt((value) => value + 1);
  };

  useEffect(() => {
    void getCapabilities().then(setCapabilities);
  }, []);
  useEffect(() => {
    if (savingBlocked || staleWorkspace) return;
    const result = writeWorkspace(handovers, activeId);
    if (result.conflict) {
      if (pristineRef.current) {
        reloadLatestRef.current(true);
        return;
      }
      staleRef.current = true;
      setStaleWorkspace(true);
      return;
    }
    if (result.ok) pristineRef.current = false;
    // Saved data became unreadable while open: offer the explicit reset.
    if (result.unreadable) setSavingBlocked(true);
    setStorageWarning(result.ok ? null : (result.error ?? 'This handover could not be saved.'));
  }, [handovers, activeId, savingBlocked, staleWorkspace]);
  useEffect(() => {
    setDialogError('');
  }, [dialog]);
  useLayoutEffect(() => {
    // Open dialogs show these themselves; the page's own notices are behind the backdrop.
    publishDialogNotice({
      ...(staleWorkspace
        ? { stale: { message: STALE_DIALOG_MESSAGE, onReload: () => reloadLatestRef.current() } }
        : {}),
      ...(dialogError ? { error: dialogError } : {}),
      attempt: dialogAttempt,
    });
  }, [staleWorkspace, dialogError, dialogAttempt]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      if (hasNewerSavedWorkspace()) {
        if (pristineRef.current) {
          reloadLatestRef.current(true);
          return;
        }
        staleRef.current = true;
        setStaleWorkspace(true);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    const current = workspaceRef.current.find((handover) => handover.id === activeId);
    if (!current) return;
    const keepDrafts = keepDraftsRef.current;
    keepDraftsRef.current = false;
    if (!keepDrafts) {
      setIncomingText(
        [...current.utterances].reverse().find((utterance) => utterance.role === 'incoming')
          ?.text ?? '',
      );
      setOutgoingText(
        [...current.utterances].reverse().find((utterance) => utterance.role === 'outgoing')
          ?.text ??
          (current.id.startsWith('demo-') ? DEMO_TRANSCRIPTS[current.language].outgoing : ''),
      );
    }
    setLanguage(current.participantLanguages.incoming);
    setGuided(!current.id.startsWith('demo-'));
    setChannel('board');
    setScope(null);
    setPendingAudio(null);
    setError('');
    setRole('incoming');
    // A reload that had to switch handovers keeps a dialog that is not tied to one.
    setDialog((open) =>
      keepDrafts &&
      (open?.kind === 'new' || open?.kind === 'new-manual' || open?.kind === 'restore-workspace')
        ? open
        : null,
    );
  }, [activeId]);
  useEffect(() => {
    // Expose the on-screen keyboard height so sticky actions can stay above it.
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      document.documentElement.style.setProperty(
        '--keyboard-inset',
        `${Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))}px`,
      );
      // Too little room above a keyboard for the field and pinned actions together.
      document.documentElement.toggleAttribute('data-short-viewport', viewport.height < 260);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timeout);
  }, [toast]);
  useEffect(() => {
    if (!mobileNav) return;
    const viewport = window.matchMedia('(max-width: 760px)');
    if (!viewport.matches) {
      setMobileNav(false);
      return;
    }
    const previous = document.activeElement as HTMLElement | null;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () =>
      Array.from(
        navigationPanel.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), [tabindex="0"]',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
    focusables()[0]?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileNav(false);
      }
      if (event.key === 'Tab') {
        const elements = focusables();
        const first = elements[0];
        const last = elements.at(-1);
        if (!first) {
          event.preventDefault();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last ||
            !navigationPanel.current?.contains(document.activeElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    const resize = () => {
      if (!viewport.matches) setMobileNav(false);
    };
    document.addEventListener('keydown', key);
    viewport.addEventListener('change', resize);
    return () => {
      document.body.style.overflow = priorOverflow;
      document.removeEventListener('keydown', key);
      viewport.removeEventListener('change', resize);
      if (previous?.isConnected) previous.focus();
    };
  }, [mobileNav]);

  /**
   * Checked synchronously before every state transition, so an action taken in a
   * stale view (for example a confirmation of an older revision) is refused even
   * before the storage event arrives.
   */
  const blockIfStale = (): boolean => {
    if (!staleRef.current && !hasNewerSavedWorkspace()) return false;
    staleRef.current = true;
    setStaleWorkspace(true);
    setDialogAttempt((value) => value + 1);
    return true;
  };

  /**
   * Adopts the latest saved workspace while keeping typed, unsaved transcript
   * text and the open dialog with what was entered in it. `quiet` adopts newer
   * data found before this tab saved anything, without a notification.
   */
  const reloadLatestWorkspace = (quiet = false) => {
    const latest = readWorkspace();
    if (latest.warning) {
      setStorageWarning(latest.warning);
      setSavingBlocked(true);
    } else {
      // The saved data is readable and now adopted, so saving can resume.
      setStorageWarning(null);
      setSavingBlocked(false);
    }
    const next = latest.handovers.length ? latest.handovers : workspaceRef.current;
    const kept = next.find((state) => state.id === activeIdRef.current);
    const nextActive = kept ?? next.find((state) => state.id === latest.activeId) ?? next[0]!;
    workspaceRef.current = next;
    setHandovers(next);
    // Switching handovers normally loads that handover's last transcript; keep
    // the text typed here instead so nothing is lost.
    if (nextActive.id !== activeIdRef.current) keepDraftsRef.current = true;
    setActiveId(nextActive.id);
    if (scope && !nextActive.items.some((item) => item.id === scope)) setScope(null);
    setError('');
    setDialogError('');
    setReplaceNewer(false);
    staleRef.current = false;
    setStaleWorkspace(false);
    if (quiet) return;
    setToast(
      kept
        ? 'Loaded the latest saved handovers. Text you typed here was kept.'
        : 'The handover you were viewing is no longer saved (another tab deleted or replaced it). Loaded the latest saved handovers; the text you typed is still in the box below — review it before checking it against this handover.',
    );
  };

  const reloadLatestRef = useRef(reloadLatestWorkspace);
  reloadLatestRef.current = reloadLatestWorkspace;

  const commit = (id: string, transform: (state: HandoverState) => HandoverState): boolean => {
    if (blockIfStale()) return false;
    const current = workspaceRef.current.find((handover) => handover.id === id);
    if (!current) {
      fail('This handover no longer exists.');
      return false;
    }
    try {
      // Only what this change touched is rechecked; `current` was already
      // validated and revalidated when it entered memory.
      const next = restoreHandover(transform(current), { previous: current });
      const updated = workspaceRef.current.map((handover) =>
        handover.id === id ? next : handover,
      );
      workspaceRef.current = updated;
      setHandovers(updated);
      setError('');
      return true;
    } catch (cause) {
      fail(messageOf(cause));
      return false;
    }
  };

  const applyPhoneResult = (snapshot: HandoverState, sourceInstructionKey: string): boolean => {
    if (snapshot.id !== activeIdRef.current) {
      fail('This phone result belongs to another handover. Open that handover to review it.');
      return false;
    }
    return commit(snapshot.id, (current) => {
      if (
        instructionKey(current) !== sourceInstructionKey ||
        instructionKey(snapshot) !== sourceInstructionKey
      )
        throw new Error(
          'Instructions changed. Publish the current plan and get a fresh explanation before applying this phone result.',
        );
      // A synchronous local transition may occur before React has rendered the
      // new board. Never replace it using a button from the older rendered view.
      if (current.updatedAt !== active.updatedAt)
        throw new Error(
          'The board changed while this result was being applied. Review the latest work first.',
        );
      return snapshot;
    });
  };

  /** False when the handover was not added (stale tab or full workspace). */
  const addHandover = (state: HandoverState): boolean => {
    if (blockIfStale()) return false;
    if (handovers.length >= 40) {
      fail(
        'This workspace has 40 handovers. Export and delete an older handover before adding another.',
      );
      return false;
    }
    const next = [state, ...workspaceRef.current];
    workspaceRef.current = next;
    setHandovers(next);
    setActiveId(state.id);
    setView('handover');
    setDialog(null);
    setMobileNav(false);
    return true;
  };

  const checkTranscript = async () => {
    const targetId = active.id;
    const text = (role === 'incoming' ? incomingText : outgoingText).trim();
    if (!text || busy) return;
    setBusy(true);
    setError('');
    const audio = pendingAudio;
    const readbackScope = role === 'incoming' && scope ? [scope] : undefined;
    // The local rules can accept a short answer to the one detail currently asked.
    const scopedResult = comparisons.find((result) => result.itemId === scope);
    const answerField =
      readbackScope && scopedResult && mode === 'local'
        ? clarificationField(scopedResult)
        : undefined;
    try {
      const parsed = await analyzeTranscript(
        {
          text,
          role,
          language,
          items: active.items,
          utteranceId: crypto.randomUUID(),
          ...(readbackScope ? { scopeItemIds: readbackScope } : {}),
          ...(answerField ? { answerField } : {}),
        },
        { mode, accessToken },
      );
      if (targetId !== activeIdRef.current) {
        setToast('The interpretation was set aside because you switched handovers.');
        return;
      }
      if (parsed.role === 'outgoing') {
        if (targetId !== activeIdRef.current) {
          setToast('The spoken instruction result was set aside because you switched handovers.');
          return;
        }
        setDialog({ kind: 'instructions', parsed, targetId });
      } else {
        if (
          commit(targetId, (state) =>
            recordReadback(state, completeShortAnswer(state, parsed), {
              mode: readbackScope ? 'targeted' : 'full',
              ...(readbackScope ? { scopeItemIds: readbackScope } : {}),
            }),
          )
        ) {
          if (audio) {
            try {
              await saveAudio(parsed.utteranceId, audio.blob);
            } catch (cause) {
              setError(messageOf(cause));
            }
          }
          setPendingAudio(null);
          setScope(null);
          setCaptureRevision((value) => value + 1);
          // The guided view moves focus to its updated heading instead.
          setToast(guided ? '' : 'Read-back checked against the current instructions.');
          if (!guided) focusBoardResult('comparison-title');
        }
      }
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const applyInstructions = async (parsed: ParsedTranscript, targetId: string) => {
    if (targetId !== activeIdRef.current) {
      setError('Return to the original handover and review its instructions again.');
      setDialog(null);
      return;
    }
    const audio = pendingAudio;
    let instructionsChanged = false;
    const success = commit(targetId, (current) => {
      for (const item of current.items)
        if (parsed.itemRevisions[item.id] !== item.revision)
          throw new Error(
            'The plan changed while these instructions were being reviewed. Record them again against the current plan.',
          );
      if (parsed.issues.length)
        throw new Error(
          'These instructions contain unresolved ambiguity. Edit the wording or change the item directly.',
        );
      if (!parsed.claims.length)
        throw new Error(
          'No supported item instructions were found. Use the item edit controls to set the plan.',
        );
      const mentioned = new Set<string>();
      for (const claim of parsed.claims)
        for (const id of claim.itemIds) {
          if (mentioned.has(id))
            throw new Error(
              'This item has multiple instruction statements. State one clear final instruction for each item before applying changes.',
            );
          mentioned.add(id);
        }
      let next = current;
      for (const claim of parsed.claims) {
        if (claim.uncertainFields.length)
          throw new Error(
            'An instruction contains uncertain details. Clarify the wording before applying it.',
          );
        if (claim.itemIds.length > 1 && claim.quantity !== undefined) {
          const total = current.items
            .filter((item) => claim.itemIds.includes(item.id))
            .reduce((sum, item) => sum + item.quantity, 0);
          if (total !== claim.quantity)
            throw new Error(
              'A group quantity changed. Edit the individual items so the quantity is assigned correctly.',
            );
        }
        for (const id of claim.itemIds) {
          const patch: ItemPatch = { evidence: [claim.evidence] };
          if (claim.action !== undefined) patch.action = claim.action;
          if (claim.itemIds.length === 1 && claim.quantity !== undefined)
            patch.quantity = claim.quantity;
          if (claim.unit !== undefined) patch.unit = claim.unit;
          if (claim.notBefore !== undefined) patch.notBefore = claim.notBefore;
          if (claim.condition !== undefined) patch.condition = claim.condition;
          if (claim.owner !== undefined) patch.owner = claim.owner;
          const currentItem = next.items.find((item) => item.id === id);
          if (!currentItem)
            throw new Error('This instruction refers to an item that no longer exists.');
          const fields = ['action', 'quantity', 'unit', 'notBefore', 'condition', 'owner'] as const;
          const changesFacts = fields.some(
            (field) => patch[field] !== undefined && patch[field] !== currentItem[field],
          );
          // A fresh source quote can reaffirm an existing instruction. Preserve
          // its revision/confirmation when the stated facts did not change;
          // the complete outgoing utterance is still appended below.
          if (changesFacts) {
            next = reviseItem(next, id, patch);
            instructionsChanged = true;
          }
        }
      }
      return {
        ...next,
        utterances: [
          ...next.utterances,
          { ...stampInterpretation(parsed), createdAt: new Date().toISOString() },
        ],
      };
    });
    if (success) {
      if (audio) {
        try {
          await saveAudio(parsed.utteranceId, audio.blob);
        } catch (cause) {
          setError(messageOf(cause));
        }
      }
      setPendingAudio(null);
      setCaptureRevision((value) => value + 1);
      setDialog(null);
      setRole('incoming');
      setLanguage(
        workspaceRef.current.find((state) => state.id === targetId)!.participantLanguages.incoming,
      );
      setScope(null);
      setToast(
        instructionsChanged
          ? 'Instructions updated. Changed items need a fresh read-back.'
          : 'Instructions already match. Existing confirmations were kept.',
      );
    }
  };

  const confirmOne = (id: string) => {
    if (
      commit(active.id, (state) =>
        confirmItem(
          state,
          id,
          state.incomingName,
          state.items.find((item) => item.id === id)!.revision,
        ),
      )
    ) {
      setToast('');
      if (!guided)
        window.requestAnimationFrame(() =>
          document.getElementById(`item-confirmation-${id}`)?.focus({ preventScroll: true }),
        );
    }
  };
  const confirmAll = () => {
    if (
      commit(active.id, (state) =>
        state.items.reduce(
          (next, item) =>
            next.confirmations[item.id]?.itemRevision === item.revision
              ? next
              : confirmItem(next, item.id, next.incomingName, item.revision),
          state,
        ),
      )
    ) {
      setToast('');
      window.requestAnimationFrame(() =>
        document.getElementById('handover-completion')?.focus({ preventScroll: true }),
      );
    }
  };
  const selectHandover = (id: string) => {
    setActiveId(id);
    setView('handover');
    setMobileNav(false);
  };
  const switchRole = (next: ParticipantRole) => {
    if (next === role) return;
    setRole(next);
    setLanguage(active.participantLanguages[next]);
    setScope(null);
    setPendingAudio(null);
    // Capture is deliberately remounted when the participant changes. Restore
    // the active tab so keyboard users remain in the participant switcher.
    window.requestAnimationFrame(() =>
      document.getElementById(`composer-role-${next}`)?.focus({ preventScroll: true }),
    );
  };
  const changeLanguage = (next: Language) => {
    if (commit(active.id, (state) => setParticipantLanguage(state, role, next))) {
      setLanguage(next);
      setPendingAudio(null);
    }
  };
  const clarifyItem = (id: string) => {
    setRole('incoming');
    setLanguage(active.participantLanguages.incoming);
    setIncomingText('');
    setScope(id);
    setPendingAudio(null);
    // A finished notification must not cover the question being answered.
    if (guided) setToast('');
    window.setTimeout(() => document.getElementById('incoming-transcript')?.focus(), 0);
  };
  const changeChannel = (next: 'board' | 'phone') => {
    if (next === channel) return;
    // A hidden browser composer must not keep recording or speaking. Its text
    // lives here, so cancelling capture preserves the typed draft.
    stopSpeechOutput();
    document
      .querySelectorAll<HTMLAudioElement>('#board-workspace audio')
      .forEach((audio) => audio.pause());
    setPendingAudio(null);
    setCaptureRevision((value) => value + 1);
    setChannel(next);
  };
  const loadDemoReply = (kind: 'missed' | 'correct', moveFocus = false) => {
    const incomingLanguage = active.participantLanguages.incoming;
    setRole('incoming');
    setLanguage(incomingLanguage);
    setIncomingText(
      DEMO_TRANSCRIPTS[incomingLanguage][kind === 'missed' ? 'mistaken' : 'corrected'],
    );
    setScope(null);
    setPendingAudio(null);
    setCaptureRevision((value) => value + 1);
    if (moveFocus) {
      setToast('Example reply loaded. Choose Check read-back; nothing is confirmed yet.');
      window.setTimeout(() => document.getElementById('incoming-transcript')?.focus(), 0);
    }
  };
  const focusBoardResult = (id: string) => {
    setGuided(false);
    window.setTimeout(() => {
      const target = document.getElementById(id);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    }, 0);
  };
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const imported = await importHandover(file);
      const duplicate = workspaceRef.current.some((handover) => handover.id === imported.id);
      if (duplicate)
        throw new Error(
          'This handover is already in the workspace. Import does not overwrite existing work.',
        );
      if (addHandover(imported))
        setToast('Handover imported. Review its instructions before using it.');
    } catch (cause) {
      setError(messageOf(cause));
    }
    if (importInput.current) importInput.current.value = '';
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to handover
      </a>
      {mobileNav && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        ref={navigationPanel}
        id="workspace-navigation"
        className={`sidebar ${mobileNav ? 'is-open' : ''}`}
        aria-label="Workspace navigation"
      >
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            setView('handover');
            setMobileNav(false);
          }}
        >
          <VakyaMark />
          <span>Vakya</span>
        </a>
        <p className="brand-note">
          Clear handovers.
          <br />
          Clear next actions.
        </p>
        <nav className="primary-nav">
          <button
            type="button"
            className={view === 'handover' ? 'selected' : ''}
            aria-current={view === 'handover' ? 'page' : undefined}
            onClick={() => {
              setView('handover');
              setMobileNav(false);
            }}
          >
            <Mic size={20} />
            Handovers
          </button>
          <button
            type="button"
            data-testid="activity-tab"
            className={view === 'activity' ? 'selected' : ''}
            aria-current={view === 'activity' ? 'page' : undefined}
            onClick={() => {
              setView('activity');
              setMobileNav(false);
            }}
          >
            <History size={20} />
            Activity
          </button>
        </nav>
        <div className="sidebar-label">
          <span>Your handovers</span>
          <button
            type="button"
            aria-label="Add handover"
            onClick={() => {
              setMobileNav(false);
              setDialog({ kind: 'new' });
            }}
          >
            <Plus size={16} />
          </button>
        </div>
        <div className="handover-nav">
          {handovers.map((handover) => (
            <button
              type="button"
              key={handover.id}
              className={handover.id === active.id ? 'active' : ''}
              onClick={() => selectHandover(handover.id)}
            >
              <FileText size={18} />
              <span>
                <strong>{handover.title}</strong>
                <small>
                  {handover.id.startsWith('demo-')
                    ? 'Pune packing desk · Example'
                    : `${handover.outgoingName} → ${handover.incomingName}`}
                </small>
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="load-demo"
          data-testid="load-demo"
          onClick={() => {
            if (addHandover(exampleHandover())) setToast('A fresh synthetic example is ready.');
          }}
        >
          <RotateCcw size={15} />
          Load example
        </button>
        <button
          type="button"
          className="load-demo"
          data-testid="load-cross-language-demo"
          style={{ marginTop: 0 }}
          onClick={() => {
            const { outgoing, incoming } = CROSS_LANGUAGE_DEMO;
            if (addHandover(exampleHandover(outgoing, incoming)))
              setToast('A fresh synthetic two-language example is ready.');
          }}
        >
          <Languages size={15} />
          {crossLanguageExampleLabel(
            CROSS_LANGUAGE_DEMO.outgoing,
            CROSS_LANGUAGE_DEMO.incoming,
            language,
          )}
        </button>
        <div className="sidebar-footer">
          <button
            type="button"
            onClick={() => {
              setMobileNav(false);
              setDialog({ kind: 'settings' });
            }}
          >
            <Settings2 size={17} />
            Settings & privacy
          </button>
          <span className={storageWarning || staleWorkspace ? 'storage-unsaved' : ''}>
            <Laptop size={16} />
            {staleWorkspace
              ? 'Newer changes in another tab'
              : storageWarning
                ? 'Changes need saving'
                : 'Saved on this device'}
          </span>
        </div>
      </aside>

      <main
        className={`main-content ${guided && role === 'incoming' && view === 'handover' && channel === 'board' ? 'is-guided' : ''}`}
        id="main-content"
        inert={mobileNav}
      >
        <header className="page-header">
          <div className="heading-group">
            <button
              type="button"
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              aria-controls="workspace-navigation"
              aria-expanded={mobileNav}
              onClick={() => setMobileNav(true)}
            >
              <Menu size={23} />
            </button>
            <div>
              <h1 id="handover-heading" tabIndex={-1}>
                {active.title}
              </h1>
              <p className="handover-people">
                <span className="person-mark is-sender" aria-hidden="true">
                  {active.outgoingName.slice(0, 1)}
                </span>
                <span>{active.outgoingName}</span>
                <ArrowRight size={14} aria-hidden="true" />
                <span className="person-mark is-receiver" aria-hidden="true">
                  {active.incomingName.slice(0, 1)}
                </span>
                <span>{active.incomingName}</span>
              </p>
            </div>
          </div>
          <div className="header-actions">
            <button
              type="button"
              className="button"
              data-testid="export-handover"
              aria-label="Export handover"
              onClick={() => {
                try {
                  exportHandover(active);
                  setToast('Handover exported. Audio recordings stay on this device.');
                } catch (cause) {
                  setError(messageOf(cause));
                }
              }}
            >
              <Download size={17} />
              <span>Export</span>
            </button>
            <button
              type="button"
              className="button header-create"
              data-testid="new-handover"
              aria-label="New handover"
              onClick={() => setDialog({ kind: 'new' })}
            >
              <Plus size={18} />
              <span>New handover</span>
            </button>
          </div>
        </header>

        {toast && (
          <div className="toast workspace-feedback" role="status">
            <Check size={17} aria-hidden="true" />
            <span>{toast}</span>
            <button type="button" aria-label="Dismiss notification" onClick={() => setToast('')}>
              <X size={15} />
            </button>
          </div>
        )}

        {storageWarning && (
          <div className="storage-warning" role="alert" data-testid="storage-warning">
            <Info size={19} />
            <div>
              <strong>Keep a copy of your work</strong>
              <p>{storageWarning}</p>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  try {
                    downloadStoredWorkspace();
                  } catch (cause) {
                    setError(messageOf(cause));
                  }
                }}
              >
                Back up saved data
              </button>
              {savingBlocked && (
                <button
                  type="button"
                  className="text-button"
                  data-testid="reset-storage"
                  onClick={() => setDialog({ kind: 'reset' })}
                >
                  Reset saved workspace
                </button>
              )}
            </div>
          </div>
        )}
        {staleWorkspace && (
          <div className="storage-warning" role="alert" data-testid="stale-workspace-notice">
            <Info size={19} />
            <div>
              <strong>Newer changes in another tab</strong>
              <p>{STALE_WORKSPACE_MESSAGE}</p>
              <button
                type="button"
                className="text-button"
                data-testid="reload-workspace"
                onClick={() => reloadLatestWorkspace()}
              >
                Reload latest
              </button>
            </div>
          </div>
        )}
        {active.recheckNotice && (
          <div className="storage-warning" role="status" data-testid="legacy-recheck-notice">
            <Info size={19} />
            <div>
              <strong>{ui(language, 'checkAgain')}</strong>
              <p>{ui(language, 'legacyRecheck')}</p>
              <p>
                {active.recheckNotice.itemIds
                  .map((id) => active.items.find((item) => item.id === id)?.label ?? id)
                  .join(' · ')}
              </p>
            </div>
          </div>
        )}
        {pendingSourceReviewItemIds(active).length > 0 && (
          <div className="storage-warning" role="status" data-testid="source-review-notice">
            <Info size={19} />
            <div>
              <strong>Review instruction wording</strong>
              <p>
                After an interpretation update, the saved instruction words for these items read
                differently from the plan. The plan was not changed. The outgoing worker should
                check it and edit any item that is wrong.
              </p>
              <p>
                {pendingSourceReviewItemIds(active)
                  .map((id) => active.items.find((item) => item.id === id)?.label ?? id)
                  .join(' · ')}
              </p>
              <button
                type="button"
                className="text-button"
                data-testid="acknowledge-source-review"
                onClick={() => commit(active.id, (state) => acknowledgeSourceReview(state))}
              >
                Plan reviewed
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert">
            <Info size={18} />
            <span>{error}</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Dismiss error"
              onClick={() => setError('')}
            >
              <X size={17} />
            </button>
          </div>
        )}

        {view === 'handover' ? (
          <>
            <div className="workspace-toolbar">
              <div className="channel-switch" role="group" aria-label="Handover channel">
                <button
                  type="button"
                  data-testid="board-channel"
                  aria-pressed={channel === 'board'}
                  aria-controls="board-workspace"
                  disabled={busy}
                  onClick={() => changeChannel('board')}
                >
                  <LayoutDashboard size={18} />
                  Board
                </button>
                <button
                  type="button"
                  data-testid="phone-channel"
                  aria-pressed={channel === 'phone'}
                  aria-controls="phone-workspace"
                  disabled={busy}
                  onClick={() => changeChannel('phone')}
                >
                  <Phone size={18} />
                  Phone
                </button>
              </div>
              <div
                className="workspace-view-toggle"
                role="group"
                aria-label="Handover view"
                hidden={channel !== 'board'}
              >
                <button
                  className={`button button-small ${guided ? 'language-selected' : ''}`}
                  type="button"
                  aria-pressed={guided}
                  onClick={() => setGuided(true)}
                  data-testid="guided-view"
                >
                  {ui(language, 'workerView')}
                </button>
                <button
                  className={`button button-small ${!guided ? 'language-selected' : ''}`}
                  type="button"
                  aria-pressed={!guided}
                  onClick={() => setGuided(false)}
                  data-testid="full-view"
                >
                  {ui(language, 'fullView')}
                </button>
              </div>
            </div>
            <div id="board-workspace" hidden={channel !== 'board'}>
              {guided && (
                <div className="board-tools">
                  <ol className="steps" aria-label="Handover progress">
                    <li className="done">
                      <span className="step-number">
                        <Check size={16} />
                      </span>
                      <strong>Instructions</strong>
                    </li>
                    <li
                      className={matches ? 'done' : 'current'}
                      aria-current={!matches ? 'step' : undefined}
                    >
                      <span className="step-number">{matches ? <Check size={16} /> : '2'}</span>
                      <strong>Check read-back</strong>
                    </li>
                    <li
                      className={complete ? 'done' : matches ? 'current' : ''}
                      aria-current={matches && !complete ? 'step' : undefined}
                    >
                      <span className="step-number">{complete ? <Check size={16} /> : '3'}</span>
                      <strong>Confirm</strong>
                    </li>
                  </ol>
                </div>
              )}
              <div className={`workspace-grid ${guided ? 'guided-workspace' : ''}`}>
                <div className="conversation-column">
                  {!guided && role === 'incoming' && (
                    <ComparisonPanel
                      state={active}
                      comparisons={comparisons}
                      language={language}
                      busy={busy}
                      onClarify={clarifyItem}
                      onReviewConfirmation={() => focusBoardResult('confirm-handover')}
                    />
                  )}
                  {guided && role === 'incoming' && (
                    <RecipientGuide
                      state={active}
                      comparisons={comparisons}
                      language={language}
                      scope={scope}
                      onClarify={clarifyItem}
                      onConfirm={confirmOne}
                      onReview={() => setGuided(false)}
                      busy={busy}
                    />
                  )}
                  <VoiceComposer
                    key={`${active.id}-${role}-${scope ?? 'full'}-${captureRevision}`}
                    role={role}
                    setRole={switchRole}
                    text={role === 'incoming' ? incomingText : outgoingText}
                    setText={role === 'incoming' ? setIncomingText : setOutgoingText}
                    language={language}
                    setLanguage={changeLanguage}
                    contextKey={`${active.id}:${active.items.map((item) => `${item.id}:${item.revision}`).join(',')}`}
                    name={role === 'incoming' ? active.incomingName : active.outgoingName}
                    busy={busy}
                    compact={!guided}
                    draftUnchecked={draftUnchecked}
                    exampleTools={
                      isDemo && !guided
                        ? (captureBusy) => (
                            <DemoGuide
                              state={active}
                              comparisons={comparisons}
                              language={language}
                              busy={captureBusy || busy || savingBlocked || staleWorkspace}
                              onCorrectedReply={() => loadDemoReply('correct', true)}
                              onReviewDifference={() => focusBoardResult('comparison-title')}
                              onReviewConfirmation={() => focusBoardResult('confirm-handover')}
                              onTryChange={(item) => setDialog({ kind: 'release', item })}
                            />
                          )
                        : undefined
                    }
                    onSubmit={() => void checkTranscript()}
                    onAudio={setPendingAudio}
                    scope={
                      scope ? active.items.find((item) => item.id === scope)?.label : undefined
                    }
                    scopeQuestion={scopeQuestion}
                    clearScope={() => {
                      setScope(null);
                      setPendingAudio(null);
                      setIncomingText('');
                    }}
                  />
                  {!guided && role === 'outgoing' && (
                    <ComparisonPanel
                      state={active}
                      comparisons={comparisons}
                      language={language}
                      busy={busy}
                      onClarify={clarifyItem}
                      onReviewConfirmation={() => focusBoardResult('confirm-handover')}
                    />
                  )}
                  <div className="workspace-note">
                    <Info size={15} />
                    <p>
                      {isDemo ? 'Synthetic example · No real parcels or customers. ' : ''}Checks
                      compare the stated plan and read-back; they do not verify that the work
                      happened.{' '}
                      <button type="button" onClick={() => setDialog({ kind: 'settings' })}>
                        {mode === 'local'
                          ? 'Local checks · view limits'
                          : 'Model extraction · view details'}
                        <ChevronRight size={12} />
                      </button>
                    </p>
                  </div>
                </div>
                {!guided && (
                  <ActionBoard
                    state={active}
                    comparisons={comparisons}
                    language={language}
                    busy={busy}
                    onConfirm={confirmOne}
                    onConfirmAll={confirmAll}
                    onEdit={(item) => setDialog({ kind: 'edit', item })}
                    onRelease={(item) => setDialog({ kind: 'release', item })}
                  />
                )}
              </div>
            </div>
          </>
        ) : (
          <ActivityFeed state={active} onBack={() => setView('handover')} />
        )}
        {/* Keep the phone controller mounted when switching channel or viewing
            history: an ongoing session and its polling must survive navigation. */}
        <div id="phone-workspace" hidden={view !== 'handover' || channel !== 'phone'}>
          <PhoneHandoverPanel
            key={active.id}
            state={active}
            onApply={applyPhoneResult}
            disabled={savingBlocked || staleWorkspace}
          />
        </div>
        <footer className="page-footer">
          <span>Vakya</span>
          <span>One clear plan. A better handover.</span>
          <button
            type="button"
            onClick={() => {
              try {
                printHandover(active);
              } catch (cause) {
                setError(messageOf(cause));
              }
            }}
          >
            <Printer size={14} />
            Print handover
          </button>
        </footer>
      </main>

      <input
        type="file"
        ref={importInput}
        className="sr-only"
        accept="application/json,.json"
        aria-label="Import handover file"
        onChange={(event) => void importFile(event.target.files?.[0])}
      />
      <input
        type="file"
        className="sr-only"
        ref={workspaceImportInput}
        accept="application/json,.json"
        aria-label="Restore workspace backup file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          try {
            const preview = await importWorkspaceBackup(file);
            if (!preview.handovers.length)
              throw new Error(
                'This backup has no handovers. The current workspace has not changed.',
              );
            setReplaceNewer(false);
            setDialog({
              kind: 'restore-workspace',
              raw: await file.text(),
              count: preview.handovers.length,
            });
          } catch (cause) {
            setError(messageOf(cause));
          }
          if (workspaceImportInput.current) workspaceImportInput.current.value = '';
        }}
      />
      {dialog?.kind === 'new' && (
        <SpokenHandover
          initialLanguage={active.participantLanguages.outgoing}
          initialDraft={spokenDraftRef.current}
          onDraftChange={keepSpokenDraft}
          onClose={() => {
            // Kept only while another tab's newer work blocks creating it.
            if (!staleRef.current) spokenDraftRef.current = undefined;
            closeDialog();
          }}
          onManual={() => setDialog({ kind: 'new-manual' })}
          onCreate={async (state, audio) => {
            const notCreated =
              'Not created yet: another tab saved newer work. Choose “Reload latest” above; your instructions stay in this dialog.';
            // Refuse before storing audio, so a refused create leaves no orphan recording.
            if (blockIfStale()) throw new Error(notCreated);
            if (workspaceRef.current.length >= 40)
              throw new Error('Export and remove an older handover before adding another.');
            const recordingId = audio ? state.utterances[0]?.utteranceId : undefined;
            if (audio && recordingId) await saveAudio(recordingId, audio.blob);
            if (addHandover(state)) {
              spokenDraftRef.current = undefined;
              setToast('Reviewed handover created. The incoming person can now state their plan.');
              return;
            }
            // Refused after the audio was stored (another tab saved meanwhile).
            if (recordingId) void removeAudio([recordingId]).catch(() => undefined);
            throw new Error(staleRef.current ? notCreated : 'The handover was not created.');
          }}
        />
      )}
      {dialog?.kind === 'new-manual' && (
        <NewHandover
          onClose={closeDialog}
          onCreate={(input: CreateHandoverInput) => {
            try {
              if (addHandover(createHandover(input)))
                setToast('Handover created. Ask the incoming person to explain the plan.');
            } catch (cause) {
              fail(messageOf(cause));
            }
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <ItemEditor
          item={dialog.item}
          onClose={closeDialog}
          onSave={(patch) => {
            if (
              commit(active.id, (state) =>
                reviseItem(state, dialog.item.id, patch, {
                  expectedRevision: dialog.item.revision,
                }),
              )
            ) {
              setDialog(null);
              clarifyItem(dialog.item.id);
              setToast('Instruction saved. Affected confirmations have reopened.');
            }
          }}
        />
      )}
      {dialog?.kind === 'release' && (
        <Modal
          title={`Change ${dialog.item.id} to dispatch?`}
          subtitle="The outgoing person must verify the prerequisite before changing this instruction."
          onClose={closeDialog}
        >
          <div className="release-summary">
            <div className="release-identity">
              <strong>{dialog.item.label}</strong>
              <span>
                {dialog.item.quantity} {unitLabel(dialog.item.unit, 'en-IN', dialog.item.quantity)}
              </span>
            </div>
            <div className="release-transition" aria-label="Instruction change">
              <div className="release-before">
                <span className="release-version">Current · r{dialog.item.revision}</span>
                <strong>
                  <LockKeyhole size={18} aria-hidden="true" /> Hold
                </strong>
                <p>{describeItem(dialog.item)}</p>
              </div>
              <ArrowRight className="release-arrow" size={20} aria-hidden="true" />
              <div className="release-after">
                <span className="release-version">After change · r{dialog.item.revision + 1}</span>
                <strong>
                  <UnlockKeyhole size={18} aria-hidden="true" /> Dispatch
                </strong>
                {dialog.item.notBefore && (
                  <p>{describeItem({ ...dialog.item, action: 'dispatch', condition: null })}</p>
                )}
                <p>Hold condition removed</p>
              </div>
            </div>
            <p className="release-consequence">
              <RotateCcw size={16} aria-hidden="true" /> Fresh explanation required for this item.
            </p>
          </div>
          <div className="modal-actions">
            <button type="button" className="button" onClick={closeDialog}>
              Keep on hold
            </button>
            <button
              type="button"
              className="button button-primary"
              data-testid="confirm-release"
              onClick={() => {
                if (
                  commit(active.id, (state) =>
                    releaseItem(
                      state,
                      dialog.item.id,
                      `${dialog.item.condition ?? 'Release condition'} confirmed by ${state.outgoingName}`,
                      { expectedRevision: dialog.item.revision },
                    ),
                  )
                ) {
                  setDialog(null);
                  setRole('incoming');
                  setLanguage(active.participantLanguages.incoming);
                  setIncomingText('');
                  setScope(dialog.item.id);
                  setPendingAudio(null);
                  setToast(
                    `${dialog.item.label} instruction updated. Other instructions are unchanged.`,
                  );
                }
              }}
            >
              Change instruction to dispatch
              <ArrowRight size={16} />
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'instructions' && (
        <Modal
          title="Review the spoken instructions"
          subtitle="Only the listed changes will be applied. Review each one before continuing."
          onClose={closeDialog}
          wide
        >
          <div className="instruction-preview">
            <blockquote>{dialog.parsed.text}</blockquote>
            {dialog.parsed.issues.length > 0 && (
              <div className="inline-error" role="alert">
                {dialog.parsed.issues.map((issue) => (
                  <p key={issue.code + issue.evidence.start}>{issue.message}</p>
                ))}
              </div>
            )}
            {dialog.parsed.claims.map((claim) => (
              <div className="instruction-preview-row" key={claim.id}>
                <strong>
                  {claim.itemIds
                    .map((id) => active.items.find((item) => item.id === id)?.label ?? id)
                    .join(', ') || 'Unidentified item'}
                </strong>
                <p>
                  {[
                    claim.quantity !== undefined
                      ? `${claim.quantity} ${claim.unit ?? 'items'}`
                      : '',
                    claim.action,
                    claim.notBefore ? `after ${claim.notBefore}` : '',
                    claim.condition ? `condition: ${claim.condition}` : '',
                    claim.owner ? `owner: ${claim.owner}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <small>{claim.evidence.text}</small>
              </div>
            ))}
            {!dialog.parsed.claims.length && (
              <p>
                No supported instructions were found. Use the item edit buttons to set the plan
                directly.
              </p>
            )}
            <p className="field-help">
              Unmentioned fields stay as they are. Use an item’s edit controls to explicitly remove
              a time or condition.
            </p>
          </div>
          <div className="modal-actions">
            <button className="button" type="button" onClick={closeDialog}>
              Keep editing
            </button>
            <button
              className="button button-primary"
              type="button"
              disabled={!dialog.parsed.claims.length || dialog.parsed.issues.length > 0}
              onClick={() => void applyInstructions(dialog.parsed, dialog.targetId)}
            >
              <Check size={16} />
              Apply reviewed instructions
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'settings' && (
        <Modal
          title="Settings & privacy"
          subtitle="Choose how to check transcripts and manage this device’s data."
          onClose={closeDialog}
          wide
        >
          <section className="settings-section">
            <h3>Transcript checks</h3>
            <label className={`mode-option ${mode === 'local' ? 'chosen' : ''}`}>
              <input
                type="radio"
                name="check-mode"
                checked={mode === 'local'}
                onChange={() => setMode('local')}
              />
              <span>
                <strong>Local rule checks</strong>
                <small>
                  Works without a model key. Handles a bounded dispatch vocabulary in English,
                  Hindi, and Marathi. Unsupported wording remains unresolved.
                </small>
              </span>
            </label>
            <label
              className={`mode-option ${mode === 'model' ? 'chosen' : ''} ${!capabilities.modelConfigured ? 'unavailable' : ''}`}
            >
              <input
                type="radio"
                name="check-mode"
                checked={mode === 'model'}
                disabled={!capabilities.modelConfigured}
                onChange={() => setMode('model')}
              />
              <span>
                <strong>
                  Model-assisted extraction {capabilities.modelConfigured ? '' : '· key not set'}
                </strong>
                <small>
                  {capabilities.modelConfigured
                    ? `Uses the configured ${capabilities.modelName ?? 'model'} service. Transcripts and plan items are sent to the server; deterministic checks still control confirmation.`
                    : 'A model provider has not been configured on this server. Local rule checks remain available.'}
                </small>
              </span>
            </label>
            {capabilities.modelConfigured && capabilities.requiresToken && mode === 'model' && (
              <div className="field">
                <label htmlFor="application-access-token">Application access token</label>
                <input
                  id="application-access-token"
                  aria-describedby="application-access-token-help"
                  type="password"
                  autoComplete="off"
                  value={accessToken}
                  onChange={(event) => setAccessToken(event.target.value)}
                />
                <span id="application-access-token-help" className="field-help">
                  Kept only in this tab’s memory. This is the application token, never a
                  model-provider API key.
                </span>
              </div>
            )}
          </section>
          <section className="settings-section">
            <h3>Who can access this handover?</h3>
            <p>
              Plans and transcripts are saved in this browser. Audio is stored on this device.
              Anyone using the same browser profile can view them. Participant names are labels, not
              authenticated identities.
            </p>
            <p>
              Browser dictation may send audio to your browser’s speech service. Model-assisted
              extraction sends the transcript and plan to the configured server. Export files
              contain transcripts and the event history; they do not contain audio.
            </p>
            <p>
              Use synthetic data for demonstrations. This prototype does not dispatch parcels or
              connect to a warehouse system.
            </p>
          </section>
          <section className="settings-section">
            <h3>Data controls</h3>
            <div className="data-controls">
              <button
                type="button"
                className="button button-small"
                onClick={() => {
                  try {
                    downloadStoredWorkspace();
                  } catch (cause) {
                    setError(messageOf(cause));
                  }
                }}
              >
                <Download size={16} />
                Back up saved workspace
              </button>
              <button
                type="button"
                className="button button-small"
                onClick={() => {
                  closeDialog();
                  workspaceImportInput.current?.click();
                }}
              >
                <Upload size={16} />
                Restore workspace backup
              </button>
              <button
                type="button"
                className="button button-small"
                onClick={() => {
                  closeDialog();
                  importInput.current?.click();
                }}
              >
                <Upload size={16} />
                Import handover
              </button>
              <button
                type="button"
                className="button button-small"
                onClick={() => exportHandover(active)}
              >
                <Download size={16} />
                Export handover
              </button>
              <button
                type="button"
                className="button button-small danger-button"
                onClick={() => setDialog({ kind: 'delete' })}
              >
                <Trash2 size={16} />
                Delete this handover
              </button>
            </div>
          </section>
          <div className="modal-actions">
            <button type="button" className="button button-primary" onClick={closeDialog}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'reset' && (
        <Modal
          title="Reset the unreadable saved workspace?"
          subtitle="Back up the original data first if you need to recover it later."
          onClose={closeDialog}
        >
          <p>
            This removes the unreadable workspace and saves the handovers currently shown on screen.
            Existing audio recordings are not removed.
          </p>
          <div className="modal-actions">
            <button className="button" type="button" onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                try {
                  const result = resetSavedWorkspace(handovers, activeId);
                  if (result.newer) {
                    // Another tab already saved readable or different data:
                    // never wipe it. Switch to the reload path instead, so this
                    // tab's unsaved work can still be exported before reloading.
                    staleRef.current = true;
                    setStaleWorkspace(true);
                    closeDialog();
                    setError(
                      'Nothing was reset: another tab has already saved newer work. Export anything you need from this tab, then reload the latest.',
                    );
                    return;
                  }
                  if (!result.ok) throw new Error(result.error);
                  setSavingBlocked(false);
                  setStorageWarning(null);
                  staleRef.current = false;
                  setStaleWorkspace(false);
                  closeDialog();
                  setToast('The current workspace is saved.');
                } catch (cause) {
                  setError(messageOf(cause));
                }
              }}
            >
              Reset and save current workspace
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'restore-workspace' && (
        <Modal
          title="Restore this workspace backup?"
          subtitle={`${dialog.count} validated handover${dialog.count === 1 ? '' : 's'}`}
          onClose={closeDialog}
        >
          <p>
            This replaces this browser’s handovers with the backup. Download a copy of the current
            saved workspace first. Audio is not in the backup; existing recordings on this device
            stay available when their identifiers match.
          </p>
          {restoreOverNewer && (
            <div className="inline-error" role="alert" data-testid="restore-replaces-newer">
              <p>
                Another tab saved newer work after this tab last loaded. Restoring also replaces
                that newer work, not only what this tab shows. Reload the latest first to see it.
              </p>
              <label className="review-attestation">
                <input
                  type="checkbox"
                  data-testid="confirm-replace-newer"
                  checked={replaceNewer}
                  onChange={(event) => setReplaceNewer(event.target.checked)}
                />
                Replace the newer work from the other tab as well
              </label>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="button" onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                try {
                  downloadStoredWorkspace();
                } catch (cause) {
                  setError(messageOf(cause));
                }
              }}
            >
              Back up current workspace
            </button>
            <button
              type="button"
              className="button button-primary"
              data-testid="confirm-workspace-restore"
              disabled={restoreOverNewer && !replaceNewer}
              onClick={() => {
                // Newer work may have arrived since this dialog was drawn.
                if (!replaceNewer && (staleRef.current || hasNewerSavedWorkspace())) {
                  staleRef.current = true;
                  setStaleWorkspace(true);
                  return;
                }
                try {
                  const restored = restoreWorkspaceBackup(dialog.raw);
                  const current =
                    restored.handovers.find((state) => state.id === restored.activeId) ??
                    restored.handovers[0]!;
                  workspaceRef.current = restored.handovers;
                  setHandovers(restored.handovers);
                  setActiveId(current.id);
                  setSavingBlocked(false);
                  setStorageWarning(null);
                  staleRef.current = false;
                  setStaleWorkspace(false);
                  setRole('incoming');
                  setLanguage(current.participantLanguages.incoming);
                  setScope(null);
                  setPendingAudio(null);
                  setCaptureRevision((value) => value + 1);
                  setGuided(!current.id.startsWith('demo-'));
                  setView('handover');
                  setIncomingText(
                    [...current.utterances]
                      .reverse()
                      .find((utterance) => utterance.role === 'incoming')?.text ?? '',
                  );
                  setOutgoingText(
                    [...current.utterances]
                      .reverse()
                      .find((utterance) => utterance.role === 'outgoing')?.text ?? '',
                  );
                  setDialog(null);
                  setError('');
                  setToast('Workspace restored from the validated backup.');
                } catch (cause) {
                  fail(messageOf(cause));
                }
              }}
            >
              Replace with this backup
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'delete' && (
        <Modal title="Delete this handover?" subtitle={active.title} onClose={closeDialog}>
          <p>
            Its instructions, transcripts, history, and recordings will be removed from this device.
            Export a copy first if you need it.
          </p>
          <div className="modal-actions">
            <button className="button" type="button" onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="button"
              className="button danger-button"
              onClick={() => {
                if (blockIfStale()) {
                  closeDialog();
                  return;
                }
                const deleted = active;
                const remaining = workspaceRef.current.filter(
                  (handover) => handover.id !== active.id,
                );
                const next = remaining.length ? remaining : [exampleHandover()];
                workspaceRef.current = next;
                setHandovers(next);
                setActiveId(next[0]!.id);
                closeDialog();
                void removeAudio(
                  deleted.utterances.map((utterance) => utterance.utteranceId),
                ).catch((cause) => setError(messageOf(cause)));
                setToast('Handover deleted from this workspace.');
              }}
            >
              <Trash2 size={16} />
              Delete handover
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
