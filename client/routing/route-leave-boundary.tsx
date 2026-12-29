import {
  useNavigationGuard,
  type NavigationAttempt,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useState,
  type PropsWithChildren,
  type ReactElement,
} from 'react';
import { ShellDraft, type ShellDraftProps } from './shell-draft.js';
import { useLocation, useNavigate, type Path } from 'react-router';
import { OwnDiscardQuestion } from '../components/route-overlay.js';
import { ConfirmAction } from '../pages/settings/shared.js';
import { ProfileSwitchDraftDialog } from './profile-switch-draft-dialog.js';

/* eslint-disable react-refresh/only-export-components -- the route boundary and its hook share one context */

type Decision = boolean | Promise<boolean>;
type SwitchTarget = Pick<Path, 'pathname' | 'search'>;
interface ProfileDraft {
  readonly profileName: string;
  readonly save?: () => Promise<boolean>;
}
interface Prompt {
  readonly owner: LeaveController;
  readonly title: string;
  readonly description: string;
  readonly profileDraft?: ProfileDraft;
}

class LeaveController {
  dirty = false;
  busy = false;
  active = false;
  private allowed = false;
  private pending?: {
    promise: Promise<boolean>;
    resolve: (value: boolean) => void;
    forProfileSwitch: boolean;
  };

  constructor(
    readonly origin: string,
    private readonly show: (prompt: Prompt | undefined) => void,
  ) {}

  title = '';
  description = '';
  onDiscard?: () => void;
  profileDraft?: ProfileDraft;

  update(
    dirty: boolean,
    busy: boolean,
    onDiscard: (() => void) | undefined,
    title: string,
    description: string,
    profileDraft?: ProfileDraft,
  ): void {
    this.dirty = dirty;
    this.busy = busy;
    this.onDiscard = onDiscard;
    this.title = title;
    this.description = description;
    this.profileDraft = profileDraft;
    if (!dirty && !busy) this.cancel();
  }

  guard = (forProfileSwitch = false): Decision => {
    if (this.allowed) return true;
    if (this.busy) return false;
    if (!this.dirty) return true;
    if (!this.pending) {
      let resolve!: (value: boolean) => void;
      const promise = new Promise<boolean>((done) => {
        resolve = done;
      });
      this.pending = { promise, resolve, forProfileSwitch };
      this.show({
        owner: this,
        title: this.title,
        description: this.description,
        profileDraft: forProfileSwitch ? this.profileDraft : undefined,
      });
    }
    return this.pending.forProfileSwitch === forProfileSwitch
      ? this.pending.promise
      : false;
  };

  decide(value: boolean, discard = value): void {
    if (discard) this.onDiscard?.();
    this.allowed = value && !this.pending?.forProfileSwitch;
    this.pending?.resolve(value);
    this.pending = undefined;
    this.show(undefined);
  }

  saveForProfileSwitch = async (): Promise<boolean> => {
    const request = this.pending;
    const save = this.profileDraft?.save;
    if (!request?.forProfileSwitch || !save || this.busy) return false;
    if (!(await save()) || this.pending !== request) return false;
    this.decide(true, false);
    return true;
  };

  allow = (): void => {
    this.allowed = true;
  };
  reset(): void {
    this.allowed = false;
  }
  cancel(): void {
    if (this.pending) this.decide(false);
  }
}

class LeaveScope {
  private readonly entries = new Set<LeaveController>();
  private hidden = false;
  private generation = 0;
  private approvedSwitch?: SwitchTarget;
  private switching = false;
  constructor(private readonly dirtyChanged: (dirty: boolean) => void) {}

  changed = (): void => {
    this.dirtyChanged([...this.entries].some((entry) => entry.dirty));
  };
  attach(entry: LeaveController): void {
    entry.active = true;
    this.entries.add(entry);
    this.changed();
  }
  detach(entry: LeaveController): void {
    entry.active = false;
    // Activity disconnects Effects before the shell commits its new visibility.
    queueMicrotask(() => {
      if (!entry.active && !this.hidden) this.remove(entry);
    });
  }
  private remove(entry: LeaveController): void {
    this.entries.delete(entry);
    entry.cancel();
    this.changed();
  }
  update(hidden: boolean, pathname: string): void {
    this.approvedSwitch = undefined;
    if (this.hidden !== hidden) {
      this.generation += 1;
      this.hidden = hidden;
      // A confirmation started before concealment must not discard or resume its old navigation on recovery.
      if (hidden) for (const entry of this.entries) entry.cancel();
    }
    for (const entry of this.entries) {
      if (pathname !== entry.origin && !pathname.startsWith(`${entry.origin}/`))
        this.remove(entry);
      else entry.reset();
    }
  }
  prune(): void {
    if (!this.hidden)
      for (const entry of this.entries) if (!entry.active) this.remove(entry);
  }
  guard = ({ action, destination }: NavigationAttempt): Decision => {
    const approved = this.approvedSwitch;
    if (
      action === 'push' &&
      approved &&
      destination?.pathname === approved.pathname &&
      destination?.search === approved.search
    ) {
      this.approvedSwitch = undefined;
      return true;
    }
    return this.check(false);
  };
  switchProfile = async (
    target: SwitchTarget,
    proceed: () => void,
    signal?: AbortSignal,
  ) => {
    if (this.switching) return false;
    this.switching = true;
    const generation = this.generation;
    try {
      if (
        !(await this.check(true, signal)) ||
        generation !== this.generation ||
        signal?.aborted
      )
        return false;
      this.approvedSwitch = target;
      proceed();
      return true;
    } finally {
      this.switching = false;
      this.approvedSwitch = undefined;
    }
  };
  private check(forProfileSwitch: boolean, signal?: AbortSignal): Decision {
    const generation = this.generation;
    const remaining = [...this.entries];
    const next = (): Decision => {
      if (
        signal?.aborted ||
        generation !== this.generation ||
        (this.hidden && this.entries.size > 0)
      )
        return false;
      const entry = remaining.shift();
      if (!entry) return true;
      const value = entry.guard(forProfileSwitch);
      if (typeof value === 'boolean') return value && next();
      // A revoked profile must also dismiss its pending discard/save prompt.
      const cancel = () => entry.cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      return value.then((allowed) => {
        signal?.removeEventListener('abort', cancel);
        return allowed && next();
      });
    };
    return next();
  }
  dispose(): void {
    for (const entry of this.entries) entry.cancel();
    this.entries.clear();
  }
}

interface BoundaryContext {
  readonly scope: LeaveScope;
  readonly show: (prompt: Prompt | undefined) => void;
}
const Context = createContext<BoundaryContext | undefined>(undefined);

function useBeforeUnload(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

function promptDialog(prompt: Prompt | undefined): ReactElement | null {
  if (prompt?.profileDraft)
    return (
      <ProfileSwitchDraftDialog
        profileName={prompt.profileDraft.profileName}
        decide={(discard) => prompt.owner.decide(discard)}
        save={
          prompt.profileDraft.save
            ? prompt.owner.saveForProfileSwitch
            : undefined
        }
      />
    );
  return prompt ? (
    <ConfirmAction
      open
      title={prompt.title}
      description={prompt.description}
      busy={false}
      onCancel={() => prompt.owner.decide(false)}
      onConfirm={() => prompt.owner.decide(true)}
    />
  ) : null;
}

/** The shell owns leave decisions and their UI, outside every page's Activity and its nested routes. */
export function RouteLeaveBoundary({
  hidden,
  children,
}: PropsWithChildren<{ readonly hidden: boolean }>): ReactElement {
  const location = useLocation();
  const [prompt, setPrompt] = useState<Prompt>();
  const [dirty, setDirty] = useState(false);
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial value for this mount.
  const [context] = useState(() => ({
    scope: new LeaveScope(setDirty),
    show: setPrompt,
  }));
  useNavigationGuard(context.scope.guard);
  useBeforeUnload(dirty);
  useLayoutEffect(
    () => context.scope.update(hidden, location.pathname),
    [context, hidden, location.pathname, location.key],
  );
  useEffect(() => {
    context.scope.prune();
  }, [context, hidden]);
  useEffect(() => () => context.scope.dispose(), [context]);
  return (
    <Context.Provider value={context}>
      <ShellDraft.Provider data-office-cluster='dialog' value={RegisterDraft}>
        {children}
      </ShellDraft.Provider>
      {promptDialog(prompt)}
    </Context.Provider>
  );
}

/** Compatible with standalone form renders; routed forms keep protection in the shell during permission rechecks. */
export function usePageLeave(
  dirty: boolean,
  busy: boolean,
  onDiscard?: () => void,
  profileDraft?: ProfileDraft,
) {
  const boundary = useContext(Context);
  const { t } = useTranslation();
  const location = useLocation();
  const [prompt, setPrompt] = useState<Prompt>();
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial value for this mount.
  const [controller] = useState(
    () => new LeaveController(location.pathname, boundary?.show ?? setPrompt),
  );
  useNavigationGuard(() => (boundary ? true : controller.guard()));
  useBeforeUnload(!boundary && dirty);
  useLayoutEffect(() => {
    controller.update(
      dirty,
      busy,
      onDiscard,
      t('settings.discardTitle'),
      t('settings.discardHint'),
      profileDraft,
    );
    boundary?.scope.changed();
  }, [controller, dirty, busy, onDiscard, boundary, t, profileDraft]);
  useLayoutEffect(() => {
    controller.reset();
  }, [controller, location.key]);
  useLayoutEffect(() => {
    if (!boundary) return () => controller.cancel();
    boundary.scope.attach(controller);
    return () => boundary.scope.detach(controller);
  }, [boundary, controller]);
  return {
    guard: () => controller.guard(),
    allow: controller.allow,
    // A local confirmation covers only the immediate navigation, even if it stays on this page.
    approved: (proceed: () => void) => {
      controller.allow();
      try {
        proceed();
      } finally {
        controller.reset();
      }
    },
    // Rendered inside the form's overlay, where it also tells the overlay that this form asks its own question.
    dialog: (
      <>
        <OwnDiscardQuestion />
        {boundary ? null : promptDialog(prompt)}
      </>
    ),
  };
}

/** A logo switch asks the mounted page before committing this tab's navigation. */
export function useProfileSwitchNavigation() {
  const boundary = useContext(Context);
  const navigate = useNavigate();
  return (
    target: SwitchTarget,
    signal?: AbortSignal,
    onApproved?: () => void,
  ) => {
    if (signal?.aborted) return false;
    const proceed = () => {
      onApproved?.();
      void navigate(target);
    };
    if (!boundary) {
      proceed();
      return true;
    }
    return boundary.scope.switchProfile(target, proceed, signal);
  };
}

function RegisterDraft({ dirty, busy, approved }: ShellDraftProps) {
  const leave = usePageLeave(dirty, busy);
  useImperativeHandle(approved, () => leave.approved);
  return null;
}
