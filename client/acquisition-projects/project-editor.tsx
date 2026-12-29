import { projectDialogue, type Answer } from './project-dialogue.js';
import { ApiClientError, createUuid } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { StatusBadge } from '#components/status-badge';
import { useCrmApi } from '#components/crm/api';
import { ConfirmAction } from '../pages/settings/shared.js';
import { usePageLeave } from '../routing/route-leave-boundary.js';
import { useTrialAccess } from '../pages/settings/office-trial-access.js';
import { acquisitionProjectText } from './project-text.js';
import {
  draftProjectRequest,
  emptyProject,
  emptyProcess,
  projectEndpoint,
  type Project,
  type ProjectCommand,
  type ProjectDefinition,
  type ProjectOptions,
  type ProjectPreview,
} from './project-definition.js';
import { ProjectCapabilityTransfer } from './project-capability-transfer.js';
import { ProjectFields } from './project-fields.js';

type Copy = ReturnType<typeof acquisitionProjectText>;
type Confirmation = {
  command: ProjectCommand;
  preview: ProjectPreview;
  operationKey: string;
};

function matchesDefinition(a: ProjectDefinition, b: ProjectDefinition) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function ProjectEditor({
  project,
  projects,
  profileId,
  options,
  via,
  onReload,
  onSaved,
  onDenied,
  navigation,
}: {
  project?: Project;
  projects: Project[];
  profileId: string;
  options: ProjectOptions;
  via: ProjectCommand['via'];
  onReload: () => void;
  onSaved: (id: string, revision: number) => void;
  onDenied: () => void;
  navigation: (
    guard: (next: () => void) => void,
    disabled: boolean,
  ) => ReactNode;
}) {
  const { i18n, t } = useTranslation();
  const text = acquisitionProjectText(i18n.language);
  const api = useCrmApi();
  const formId = useId();
  const [basis, setBasis] = useState(
    () => project?.definition ?? emptyProject(),
  );
  const [definition, setDefinition] = useState(basis);
  const [baseRevision, setBaseRevision] = useState(project?.revision ?? 0);
  const [logoLoading, setLogoLoading] = useState(false);
  const [copyName, setCopyName] = useState('');
  const [request, setRequest] = useState('');
  const [answers, setAnswers] = useState<Answer[]>();
  const [requested, setRequested] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [phase, setPhase] = useState<'review' | 'save'>();
  const [message, setMessage] = useState('');
  const [discard, setDiscard] = useState<() => void>();
  const requestInFlight = useRef<AbortController>(null);
  const revision = project?.revision ?? 0;
  const revoked = useCallback(() => {
    requestInFlight.current?.abort();
    requestInFlight.current = null;
    setConfirmation(undefined);
    setPhase(undefined);
    setAnswers(undefined);
    setRequest('');
  }, [setConfirmation, setPhase, setAnswers, setRequest]);
  const access = useTrialAccess(profileId, revoked);
  useLayoutEffect(() => () => requestInFlight.current?.abort(), []);
  const pendingCommand = confirmation?.command;
  const dirty =
    !matchesDefinition(definition, basis) ||
    Boolean(copyName.trim() || request.trim()) ||
    Boolean(confirmation) ||
    logoLoading;
  const submitting = phase !== undefined || logoLoading;
  const versionChanged = baseRevision !== revision;
  const archive = project?.status === 'archived';
  const reset = () => {
    setDefinition(basis);
    setCopyName('');
    setAnswers(undefined);
    setRequest('');
    setRequested(false);
    setConfirmation(undefined);
    setMessage('');
  };
  const leave = usePageLeave(dirty, submitting, reset);
  function guard(next: () => void) {
    if (submitting) return;
    if (dirty) setDiscard(() => next);
    else next();
  }
  function edit(next: ProjectDefinition) {
    setAnswers(undefined);
    setDefinition(next);
    setRequested(false);
    setConfirmation(undefined);
    setMessage('');
  }
  function reloadChanged() {
    guard(() => {
      const current = project?.definition ?? emptyProject();
      setBasis(current);
      setDefinition(current);
      setBaseRevision(revision);
      onReload();
    });
  }
  async function send(command: ProjectCommand, accepted?: Confirmation) {
    if (requestInFlight.current || versionChanged || logoLoading) return;
    if (
      (command.action === 'draft' ||
        command.action === 'activate' ||
        command.action === 'copy') &&
      !command.definition.name.trim()
    ) {
      setMessage(text.required);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const generation = access.current;
    requestInFlight.current = controller;
    setMessage('');
    setPhase(accepted ? 'save' : 'review');
    const current = () => !signal.aborted && generation === access.current;
    try {
      if (accepted) {
        const { data } = await api<{ data: { id: string; revision: number } }>(
          projectEndpoint,
          'POST',
          { ...command, confirmation: accepted.preview.token },
          accepted.operationKey,
          signal,
        );
        if (!current()) return;
        setCopyName('');
        setAnswers(undefined);
        setRequest('');
        setRequested(false);
        setConfirmation(undefined);
        onSaved(data.id, data.revision);
      } else {
        const { data: preview } = await api<{ data: ProjectPreview }>(
          projectEndpoint,
          'POST',
          command,
          undefined,
          signal,
        );
        if (current())
          setConfirmation({
            command,
            preview,
            operationKey: Date.now() + '.' + createUuid(),
          });
      }
    } catch (failure) {
      if (!current()) return;
      if (
        failure instanceof ApiClientError &&
        (failure.status === 401 || failure.status === 403)
      ) {
        revoked();
        onDenied();
        return;
      }
      setMessage(
        accepted
          ? text.saveFailed
          : failure instanceof ApiClientError &&
              failure.status === 400 &&
              command.definition.process
            ? text.processReviewFailed
            : text.reviewFailed,
      );
    } finally {
      if (requestInFlight.current === controller) {
        requestInFlight.current = null;
        setPhase(undefined);
      }
    }
  }
  function review(action: ProjectCommand['action'], targetRevision?: number) {
    let source = definition;
    if (action === 'copy' && project)
      source = { ...project.definition, name: copyName.trim() };
    if (
      (action === 'archive' || action === 'restore' || action === 'rollback') &&
      project
    )
      source = project.definition;
    void send({
      profileId,
      projectId: project?.id,
      revision,
      via,
      action,
      definition: source,
      targetRevision,
    });
  }
  const conversation =
    answers && projectDialogue(request, definition, answers, text, options);
  const submitRequest = () => {
    const next = draftProjectRequest(request, definition, options, text);
    if (!next && projectDialogue(request, definition, [], text, options)) {
      setMessage('');
      setAnswers([]);
      return;
    }
    if (!next) {
      setMessage(text.requestInvalid);
      return;
    }
    edit(next);
    setAnswers(undefined);
    setRequest('');
    setRequested(true);
  };
  const blocked = submitting || versionChanged || Boolean(confirmation);
  const transferSources = projects.filter(
    (item) =>
      item.id !== project?.id &&
      item.profileId === profileId &&
      item.definition.process?.steps.some(({ skill }) =>
        item.definition.process?.skills.some(({ name }) => name === skill),
      ),
  );
  return (
    <div
      className='grid min-w-0 gap-4'
      data-project-dirty={dirty || undefined}
      data-project-busy={submitting || undefined}
    >
      {navigation(guard, submitting)}
      {(!confirmation || versionChanged) && (
        <>
          <Card>
            <CardHeader>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <CardTitle>{project?.name ?? text.newProject}</CardTitle>
                {project && (
                  <StatusBadge
                    tone={project.status === 'active' ? 'success' : 'neutral'}
                  >
                    {text.revision} {revision} ·{' '}
                    {project.status === 'draft'
                      ? text.draftStatus
                      : text[project.status]}
                  </StatusBadge>
                )}
              </div>
            </CardHeader>
            <CardContent className='grid gap-4'>
              {via === 'developer' && !archive && (
                <Field>
                  <FieldLabel htmlFor={formId + 'request'}>
                    {text.request}
                  </FieldLabel>
                  <Textarea
                    id={formId + 'request'}
                    aria-describedby={formId + 'request-hint'}
                    value={request}
                    disabled={blocked}
                    onChange={(event) => {
                      setRequested(false);
                      setMessage('');
                      setAnswers(undefined);
                      setRequest(event.currentTarget.value);
                    }}
                  />
                  <p
                    id={formId + 'request-hint'}
                    className='text-sm text-muted-foreground'
                  >
                    {text.dialogueExample} {text.requestExample}
                  </p>
                  {!conversation && (
                    <Button
                      type='button'
                      variant='outline'
                      disabled={blocked || !request.trim()}
                      onClick={submitRequest}
                    >
                      {projectDialogue(request, definition, [], text, options)
                        ? text.dialogueStart
                        : text.prepare}
                    </Button>
                  )}
                  {conversation && answers && (
                    <section
                      aria-live='polite'
                      className='grid gap-3 rounded-lg bg-muted/40 p-4'
                    >
                      {'question' in conversation ? (
                        <>
                          <h4 className='font-semibold'>
                            {conversation.question}
                          </h4>
                          <div className='flex flex-wrap gap-2'>
                            {conversation.options.map((option) => (
                              <Button
                                type='button'
                                variant='outline'
                                key={option.id}
                                disabled={blocked}
                                onClick={() =>
                                  setAnswers([
                                    ...answers,
                                    { key: conversation.key, id: option.id },
                                  ])
                                }
                              >
                                {option.label}
                              </Button>
                            ))}
                          </div>
                        </>
                      ) : 'draft' in conversation ? (
                        <>
                          <ul className='grid gap-2'>
                            {conversation.summary.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                          <Button
                            disabled={blocked}
                            type='button'
                            onClick={() => {
                              edit(conversation.draft);
                              setRequest('');
                              setRequested(true);
                            }}
                          >
                            {text.dialogueApply}
                          </Button>
                        </>
                      ) : (
                        <p role='alert'>{conversation.problem}</p>
                      )}
                      {answers.length > 0 && (
                        <Button
                          disabled={blocked}
                          type='button'
                          variant='ghost'
                          onClick={() => setAnswers(answers.slice(0, -1))}
                        >
                          {text.dialogueBack}
                        </Button>
                      )}
                    </section>
                  )}
                  <Disclosure className='text-sm'>
                    <CollapsibleTrigger
                      render={
                        <Button type='button' variant='ghost' size='sm' />
                      }
                    >
                      {text.processRequestHelp}
                    </CollapsibleTrigger>
                    <CollapsibleContent className='grid gap-1 break-words rounded-lg bg-muted/40 p-3 text-muted-foreground'>
                      <p>{text.processRequestHint}</p>
                      <p>{text.knowledgeRequestExample}</p>
                      <p>{text.skillRequestExample}</p>
                      <p>{text.stepRequestExample}</p>
                    </CollapsibleContent>
                  </Disclosure>
                  {requested && <p role='status'>{text.requested}</p>}
                </Field>
              )}
              {versionChanged && (
                <div role='alert'>
                  <p>{text.changed}</p>
                  <Button
                    type='button'
                    variant='outline'
                    onClick={reloadChanged}
                  >
                    {text.retry}
                  </Button>
                </div>
              )}
              <ProjectFields
                definition={definition}
                options={options}
                disabled={
                  phase !== undefined ||
                  versionChanged ||
                  Boolean(confirmation) ||
                  archive
                }
                transfer={
                  !blocked &&
                  !archive && (
                    <ProjectCapabilityTransfer
                      projects={transferSources}
                      target={definition.process ?? emptyProcess()}
                      change={(process) => edit({ ...definition, process })}
                      text={text}
                    />
                  )
                }
                onLogoLoading={setLogoLoading}
                edit={edit}
                text={text}
              />
              <div className='flex flex-wrap gap-2'>
                {!archive && (
                  <>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={blocked || Boolean(request.trim())}
                      onClick={() => review('draft')}
                    >
                      {text.draft}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={blocked || Boolean(request.trim())}
                      onClick={() => review('activate')}
                    >
                      {text.activate}
                    </Button>
                  </>
                )}
                {project && (
                  <Button
                    type='button'
                    variant='outline'
                    disabled={blocked || !matchesDefinition(definition, basis)}
                    onClick={() => review(archive ? 'restore' : 'archive')}
                  >
                    {archive ? text.restore : text.archive}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          {project && (
            <Card>
              <CardHeader>
                <CardTitle>{text.copy}</CardTitle>
                <p className='text-sm text-muted-foreground'>{text.copyHint}</p>
              </CardHeader>
              <CardContent className='grid gap-2'>
                <Field>
                  <FieldLabel htmlFor={formId + 'copy'}>
                    {text.copyName}
                  </FieldLabel>
                  <Input
                    id={formId + 'copy'}
                    value={copyName}
                    disabled={blocked}
                    onChange={(event) => setCopyName(event.currentTarget.value)}
                  />
                </Field>
                <Button
                  className='justify-self-start'
                  type='button'
                  variant='outline'
                  disabled={
                    blocked ||
                    !copyName.trim() ||
                    !matchesDefinition(definition, basis)
                  }
                  onClick={() => review('copy')}
                >
                  {text.copy}
                </Button>
              </CardContent>
            </Card>
          )}
          {project && (
            <Card>
              <CardHeader>
                <CardTitle>{text.history}</CardTitle>
              </CardHeader>
              <CardContent>
                {project.history.filter((entry) => entry.revision < revision)
                  .length === 0 && <p>{text.noHistory}</p>}
                <ul className='grid gap-2'>
                  {[...project.history]
                    .sort((a, b) => b.revision - a.revision)
                    .filter((entry) => entry.revision < revision)
                    .map((entry) => (
                      <li
                        key={entry.revision}
                        className='flex flex-wrap items-center justify-between gap-2'
                      >
                        <span>
                          {text.revision} {entry.revision} ·{' '}
                          {entry.definition.name} ·{' '}
                          {entry.status === 'draft'
                            ? text.draftStatus
                            : text[entry.status]}
                        </span>
                        <Button
                          type='button'
                          variant='outline'
                          disabled={
                            blocked ||
                            archive ||
                            !matchesDefinition(definition, basis)
                          }
                          onClick={() => review('rollback', entry.revision)}
                        >
                          {text.rollback}
                        </Button>
                      </li>
                    ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </>
      )}
      {logoLoading && <p role='status'>{text.logoLoading}</p>}
      {phase === 'review' && <p role='status'>{text.loading}</p>}
      {confirmation && !versionChanged && pendingCommand && (
        <PreviewReview
          confirmation={confirmation}
          options={options}
          hide={() => setConfirmation(undefined)}
          confirm={() => void send(pendingCommand, confirmation)}
          submitting={submitting}
          text={text}
        />
      )}
      {message && <p role='alert'>{message}</p>}
      <ConfirmAction
        open={Boolean(discard)}
        title={t('settings.discardTitle')}
        description={t('settings.discardHint')}
        busy={false}
        onCancel={() => setDiscard(undefined)}
        onConfirm={() => {
          const proceed = discard;
          setDiscard(undefined);
          reset();
          if (proceed) leave.approved(proceed);
        }}
      />
      {leave.dialog}
    </div>
  );
}

function PreviewReview({
  confirmation,
  options,
  confirm,
  hide,
  submitting,
  text,
}: {
  confirmation: Confirmation;
  options: ProjectOptions;
  confirm: () => void;
  hide: () => void;
  submitting: boolean;
  text: Copy;
}) {
  const header = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    header.current?.focus();
  }, []);
  const { hits, added, removed, conflicts, definition } = confirmation.preview;
  const categories = [
    { label: text.hits, values: hits },
    { label: text.added, values: added },
    { label: text.removed, values: removed },
    { label: text.conflicts, values: conflicts },
  ];
  return (
    <Card>
      <CardHeader>
        <h3
          ref={header}
          tabIndex={-1}
          className='text-lg font-semibold outline-none'
        >
          {text.preview}
        </h3>
        <p>
          {text[confirmation.command.action]} · {definition.name}
        </p>
      </CardHeader>
      <CardContent className='grid gap-4'>
        <div className='grid gap-3 sm:grid-cols-2'>
          {categories.map(({ label, values }) => (
            <section
              key={label}
              className='grid min-w-0 content-start gap-2 rounded-lg bg-muted/50 p-4'
            >
              <h4 className='font-medium'>
                {label} ({values.length})
              </h4>
              {values.length ? (
                <ul className='list-inside list-disc break-words'>
                  {[...Map.groupBy(values, (entry) => entry)].map(
                    ([entry, matches]) => (
                      <li key={entry}>
                        {entry}
                        {matches.length > 1 && ` (×${matches.length})`}
                      </li>
                    ),
                  )}
                </ul>
              ) : (
                <p>{text.none}</p>
              )}
            </section>
          ))}
        </div>
        <Disclosure>
          <CollapsibleTrigger
            render={<Button type='button' variant='outline' />}
          >
            {text.reviewedDefinition}
          </CollapsibleTrigger>
          <CollapsibleContent className='mt-3'>
            <ProjectFields
              definition={definition}
              options={options}
              disabled
              edit={() => undefined}
              text={text}
            />
          </CollapsibleContent>
        </Disclosure>
        <div className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={submitting}
            onClick={hide}
          >
            {text.cancel}
          </Button>
          <Button type='button' disabled={submitting} onClick={confirm}>
            {text.confirm}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
