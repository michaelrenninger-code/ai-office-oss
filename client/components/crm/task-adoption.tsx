import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useDemoMode } from '@nocobase/app-plugin-demo-mode/client';
import { useContext, useEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#components/ui/dialog';
import { taskAdoptionText } from '../../locales/office-adoption.js';
import type {
  taskAdoptionPreview,
  taskAdoptionResult,
} from '../../../server/providers/crm/office-task-adoption.js';
import {
  CrmReadAccess,
  dueText,
  mayEditField,
  toText,
  useCrmApi,
  useCrmText,
  useLiveSessionUserId,
  type CrmRecord,
  type Metadata,
} from './api.js';

type Preview = typeof taskAdoptionPreview._output;
type Result = typeof taskAdoptionResult._output;
type Text = ReturnType<typeof taskAdoptionText>;

type TaskAdoptionProps = { task: CrmRecord; meta?: Metadata };

export function TaskAdoption(props: TaskAdoptionProps) {
  const taskId = toText(props.task.id);
  if (!/^hv15-\S+$/.test(taskId) || taskId.length > 36) return null;
  return <ImportedTaskAdoption {...props} taskId={taskId} />;
}

function ImportedTaskAdoption({
  task,
  meta,
  taskId,
}: TaskAdoptionProps & { taskId: string }) {
  const user = useLiveSessionUserId();
  const access = useContext(CrmReadAccess);
  const demo = useDemoMode();
  const fields = meta?.permissions.tasks?.read;
  if (
    demo ||
    (access?.nativeRoute && (!access.stamp || access.user !== user)) ||
    !user ||
    meta?.userId !== user ||
    task.ownerId !== user ||
    task.status !== 'open' ||
    task.completedAt != null ||
    !Number.isFinite(Date.parse(toText(task.dueAt))) ||
    !Number.isFinite(Date.parse(toText(task.updatedAt))) ||
    !mayEditField(meta, 'tasks', task, 'dueAt') ||
    !fields ||
    (fields.fields !== '*' &&
      ![
        'id',
        'ownerId',
        'name',
        'status',
        'completedAt',
        'dueAt',
        'updatedAt',
      ].every((field) => fields.fields.includes(field)))
  )
    return null;
  return (
    <AdoptionDialog
      key={JSON.stringify([user, access?.stamp?.scope, taskId, task.updatedAt, task.dueAt])}
      taskId={taskId}
      ownerId={user}
      dueAt={toText(task.dueAt)}
      updatedAt={toText(task.updatedAt)}
      timeZone={meta.settings.timeZone}
    />
  );
}

function AdoptionDialog({
  taskId,
  ownerId,
  dueAt,
  updatedAt,
  timeZone,
}: {
  taskId: string;
  ownerId: string;
  dueAt: string;
  updatedAt: string;
  timeZone: string;
}) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = taskAdoptionText(language);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function review() {
    title.current?.focus();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview(undefined);
    setError(false);
    try {
      const { data } = await api<{ data: Preview }>(
        'tasks/adoptionPreview',
        'POST',
        { taskId },
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        data.taskId !== taskId || data.ownerId !== ownerId ||
        Date.parse(data.dueAt) !== Date.parse(dueAt) ||
        Date.parse(data.updatedAt) !== Date.parse(updatedAt)
      ) {
        setError(true);
        return;
      }
      setPreview(data);
    } catch {
      if (!controller.signal.aborted) setError(true);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void review();
        else {
          request.current?.abort();
          setPreview(undefined);
        }
      }}
    >
      <DialogTrigger
        render={<Button ref={trigger} type='button' variant='ghost' size='sm' className='h-auto min-h-8 max-w-full whitespace-normal text-left pointer-coarse:min-h-11' />}
      >
        {text('open')}
      </DialogTrigger>
      <DialogContent initialFocus={title} finalFocus={trigger}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>{text('title')}</DialogTitle>
          <DialogDescription>{text('description')}</DialogDescription>
        </DialogHeader>
        {preview ? (
          <AdoptionReview
            key={preview.token}
            {...{ preview, text, timeZone, review }}
            retire={() => {
              title.current?.focus();
              setPreview(undefined);
              setError(true);
            }}
          />
        ) : error ? (
          <>
            <p role='alert'>{text('error')}</p>
            <DialogFooter>
              <Button type='button' onClick={() => void review()}>
                {text('refresh')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <p role='status'>{text('loading')}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AdoptionReview({
  preview,
  text,
  timeZone,
  review,
  retire,
}: {
  preview: Preview;
  text: Text;
  timeZone: string;
  review: () => Promise<void>;
  retire: () => void;
}) {
  const api = useCrmApi();
  const submission = useSubmission();
  const [active, setActive] = useState(preview.active);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (done) status.current?.focus(); }, [done]);

  async function confirm() {
    setError(false);
    try {
      const result = await submission.run(
        {
          taskId: preview.taskId,
          token: preview.token,
          action: preview.active ? 'revoke' : 'activate',
          confirmed: true,
        },
        async (key, signal, command) => {
          const { data } = await api<{ data: Result }>(
            'tasks/adoption',
            'POST',
            command,
            key,
            signal,
          );
          if (
            data.taskId !== preview.taskId ||
            data.ownerId !== preview.ownerId ||
            data.dueAt !== preview.dueAt ||
            data.updatedAt !== preview.updatedAt
          )
            throw new Error('Unexpected adoption result');
          return data;
        },
      );
      if (result) {
        setActive(result.active);
        setDone(true);
      }
    } catch (cause) {
      if (cause instanceof ApiClientError && [401, 403, 404, 409].includes(cause.status)) {
        retire();
        return;
      }
      setError(true);
    }
  }

  return (
    <>
      <div>
        <p className='font-medium [overflow-wrap:anywhere]'>{preview.name}</p>
        <p className='text-muted-foreground'>{dueText(preview, timeZone)}</p>
      </div>
      <p ref={status} role='status' tabIndex={-1}>{text(active ? 'active' : 'inactive')}</p>
      {error && <p role='alert'>{text('error')}</p>}
      {!done && (
        <DialogFooter>
          {error && (
            <Button
              type='button'
              variant='outline'
              disabled={submission.submitting}
              onClick={() => void review()}
            >
              {text('refresh')}
            </Button>
          )}
          <Button
            type='button'
            disabled={submission.submitting}
            className='h-auto min-h-9 whitespace-normal pointer-coarse:min-h-11'
            onClick={() => void confirm()}
          >
            {text(active ? 'revoke' : 'activate')}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}
