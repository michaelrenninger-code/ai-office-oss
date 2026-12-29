import { OfficeModelRecommendation } from '#components/crm/office-model-recommendation';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  FileText,
  Layers3,
  ListChecks,
  Target,
  UserRound,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import { Textarea } from '#components/ui/textarea';
import { useOfficeDialogText } from './office-b-editor.js';
import {
  type Description,
  type Field,
  type AgentAnswer,
  type AgentAnswers,
  originalAgentAnswer,
  shownAgentAnswer,
} from './office-agent-answers.js';
function FieldIcon({ field, className }: { field: Field; className?: string }) {
  const props = { 'aria-hidden': true, className };
  switch (field.id) {
    case 'name':
      return <UserRound {...props} />;
    case 'task':
      return <Target {...props} />;
    case 'model':
      return <Bot {...props} />;
    case 'instruction':
      return <FileText {...props} />;
    case 'skills':
      return <ListChecks {...props} />;
    case 'tools':
      return <Wrench {...props} />;
    case 'actions':
      return <Zap {...props} />;
    case 'knowledge':
      return <BookOpen {...props} />;
    default:
      return field.kind === 'text' ? (
        <FileText {...props} />
      ) : (
        <Layers3 {...props} />
      );
  }
}

export function OfficeAgentBuilder({
  fields,
  value,
  answers,
  change,
  editManual,
  busy,
}: {
  fields: Description['fields'];
  value: Record<string, string>;
  answers: AgentAnswers;
  change: (field: Field, answer: AgentAnswer) => void;
  editManual: (field: string) => void;
  busy: boolean;
}) {
  const officeText = useOfficeDialogText();
  const title = useId();
  const [dialog, setDialog] = useState<{
    field: Field;
    answer: AgentAnswer;
    opening: number;
  }>();
  const [open, setOpen] = useState(false);
  const [guided, setGuided] = useState(false);
  const guideOpener = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pickedCount = Object.keys(answers).length;
  useLayoutEffect(() => heading.current?.focus(), []);

  return (
    <section className='office-agent-builder' aria-labelledby={title}>
      <div className='office-agent-builder-heading'>
        <h4 id={title} ref={heading} tabIndex={-1}>
          <Layers3 aria-hidden='true' />{' '}
          {officeText('Bausteine auswählen', 'Choose building blocks')}
        </h4>
        <span aria-live='polite'>
          {pickedCount
            ? officeText(pickedCount + ' geändert', pickedCount + ' changed')
            : ''}
        </span>
      </div>
      {fields.length > 0 && (
        <Button
          ref={guideOpener}
          type='button'
          variant='outline'
          className='office-agent-open'
          disabled={busy}
          aria-haspopup='dialog'
          onClick={() => setGuided(true)}
        >
          {officeText('Geführt auswählen', 'Guided selection')}{' '}
          <ArrowRight aria-hidden='true' />
        </Button>
      )}
      <div className='office-agent-fields'>
        {fields.map((field) => {
          const picked = Object.hasOwn(answers, field.id);
          const answer = picked
            ? answers[field.id]
            : originalAgentAnswer(field, value);
          const summary = shownAgentAnswer(field, answer);
          const unavailable = field.kind === 'select' && !field.options?.length;
          return (
            <Button
              key={field.id}
              type='button'
              variant='ghost'
              className='office-agent-field'
              disabled={busy}
              aria-label={field.field}
              aria-description={
                picked
                  ? officeText('Für den Vorschlag geändert', 'Changed for the proposal')
                  : undefined
              }
              aria-haspopup={unavailable ? undefined : 'dialog'}
              data-picked={picked}
              onClick={(event) => {
                if (unavailable) {
                  editManual(field.field);
                  return;
                }
                opener.current = event.currentTarget;
                setDialog((previous) => ({
                  field,
                  answer,
                  opening: (previous?.opening ?? 0) + 1,
                }));
                setOpen(true);
              }}
            >
              <FieldIcon field={field} className='office-agent-field-icon' />
              <span className='office-agent-field-copy'>
                <strong>
                  {field.field}
                  {field.required && !summary && (
                    <span aria-hidden='true'> *</span>
                  )}
                </strong>
                <small>
                  {unavailable
                    ? officeText(
                        'Auswahl im Formular prüfen',
                        'Check available choices in the form',
                      )
                    : summary || officeText('Keine Auswahl', 'No selection')}
                </small>
              </span>
              {picked ? (
                <Check
                  className='office-agent-field-marker'
                  aria-hidden='true'
                />
              ) : (
                <ChevronRight
                  className='office-agent-field-marker'
                  aria-hidden='true'
                />
              )}
            </Button>
          );
        })}
      </div>
      {guided && (
        <AgentGuidedSelection
          fields={fields}
          value={value}
          answers={answers}
          finish={(staged) => {
            for (const field of fields) {
              if (Object.hasOwn(staged, field.id))
                change(field, staged[field.id]);
            }
            setGuided(false);
          }}
          close={() => setGuided(false)}
          finalFocus={guideOpener}
          editManual={(field) => {
            setGuided(false);
            editManual(field);
          }}
        />
      )}
      {dialog && (
        <AgentFieldDialog
          key={dialog.opening}
          initial={dialog.answer}
          field={dialog.field}
          dependencies={fields
            .filter(({ id }) => dialog.field.dependsOn.includes(id))
            .map(({ field }) => field)}
          open={open}
          onOpenChange={setOpen}
          finalFocus={opener}
          apply={(answer) => {
            change(dialog.field, answer);
            setOpen(false);
          }}
          clear={() => {
            change(dialog.field, originalAgentAnswer(dialog.field, value));
            setOpen(false);
          }}
          editManual={() => {
            setOpen(false);
            editManual(dialog.field.field);
          }}
        />
      )}
    </section>
  );
}

type EditorProps = {
  field: Field;
  initial: AgentAnswer;
  dependencies: string[];
  apply: (answer: AgentAnswer) => void;
  clear?: () => void;
  editManual: () => void;
  guided?: { index: number; total: number; back: () => void };
};

function AgentFieldDialog({
  open,
  onOpenChange,
  finalFocus,
  ...editor
}: EditorProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className='office-agent-picker flex flex-col overflow-hidden sm:max-w-xl'
        finalFocus={finalFocus}
      >
        <AgentFieldEditor {...editor} />
      </DialogContent>
    </Dialog>
  );
}

function AgentGuidedSelection({
  fields,
  value,
  answers,
  finish,
  close,
  finalFocus,
  editManual,
}: {
  fields: Description['fields'];
  value: Record<string, string>;
  answers: AgentAnswers;
  finish: (staged: AgentAnswers) => void;
  close: () => void;
  finalFocus: RefObject<HTMLButtonElement | null>;
  editManual: (field: string) => void;
}) {
  const officeText = useOfficeDialogText();
  const ordered = [
    ...fields.filter(({ kind }) => kind !== 'text'),
    ...fields.filter(({ kind }) => kind === 'text'),
  ];
  const [index, setIndex] = useState(0);
  const [staged, setStaged] = useState<AgentAnswers>({});
  const field = ordered[index];
  const answerFor = (entry: Field) =>
    staged[entry.id] ?? answers[entry.id] ?? originalAgentAnswer(entry, value);
  const missing = field ? [] : missingKnowledgeAccess(ordered, answerFor);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), [index]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className='office-agent-picker flex flex-col overflow-hidden sm:max-w-xl'
        finalFocus={finalFocus}
      >
        {field ? (
          <AgentFieldEditor
            key={field.id}
            field={field}
            initial={answerFor(field)}
            dependencies={fields
              .filter(({ id }) => field.dependsOn.includes(id))
              .map((entry) => entry.field)}
            editManual={() => editManual(field.field)}
            guided={{
              index,
              total: ordered.length,
              back: () => setIndex(index - 1),
            }}
            apply={(answer) => {
              setStaged((previous) => {
                const next = { ...previous };
                const baseline =
                  answers[field.id] ?? originalAgentAnswer(field, value);
                if (JSON.stringify(baseline) === JSON.stringify(answer))
                  delete next[field.id];
                else next[field.id] = answer;
                return next;
              });
              setIndex(index + 1);
            }}
          />
        ) : (
          <>
            <DialogHeader className='shrink-0'>
              <DialogTitle ref={heading} tabIndex={-1}>
                {officeText('Auswahl prüfen', 'Review choices')}
              </DialogTitle>
              <DialogDescription>
                {missing.length
                  ? officeText(
                      'Prüfe die verknüpften Bausteine für das Profilwissen.',
                      'Check the options linked to profile knowledge.',
                    )
                  : officeText(
                      'Die Auswahl geht in den Vorschlag. Speichern erfolgt im Formular.',
                      'These choices go into the proposal. Save from the form.',
                    )}
              </DialogDescription>
            </DialogHeader>
            <div className='office-agent-picker-body -mx-6 min-h-0 flex-1 overflow-y-auto px-6'>
              {missing.length > 0 ? (
                <div role='alert' className='grid gap-2'>
                  <p>
                    {officeText(
                      'Profilwissen benötigt das PDF-Werkzeug und Leserecht.',
                      'Profile knowledge requires the PDF tool and read access.',
                    )}
                  </p>
                  {missing.map((entry) => (
                    <Button
                      key={entry.id}
                      type='button'
                      variant='outline'
                      onClick={() => setIndex(ordered.indexOf(entry))}
                    >
                      {entry.field}
                    </Button>
                  ))}
                </div>
              ) : (
                <dl className='space-y-2'>
                  {ordered
                    .filter((entry) => Object.hasOwn(staged, entry.id))
                    .map((entry) => (
                      <div
                        className='rounded-lg border p-2 [overflow-wrap:anywhere]'
                        key={entry.id}
                      >
                        <dt className='font-medium'>{entry.field}</dt>
                        <dd>
                          {shownAgentAnswer(entry, staged[entry.id]) ||
                            officeText('Keine Auswahl', 'No selection')}
                        </dd>
                      </div>
                    ))}
                  {!Object.keys(staged).length && (
                    <p>
                      {officeText(
                        'Keine Änderungen ausgewählt.',
                        'No changes selected.',
                      )}
                    </p>
                  )}
                </dl>
              )}
            </div>
            <DialogFooter className='shrink-0'>
              <Button
                type='button'
                variant='outline'
                onClick={() => setIndex(index - 1)}
              >
                <ArrowLeft aria-hidden='true' /> {officeText('Zurück', 'Back')}
              </Button>
              <Button
                type='button'
                className='office-agent-primary'
                disabled={!!missing.length}
                onClick={() => finish(staged)}
              >
                {officeText('In Vorschlag übernehmen', 'Add choices to proposal')}{' '}
                <ArrowRight aria-hidden='true' />
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function missingKnowledgeAccess(
  fields: Field[],
  answerFor: (field: Field) => AgentAnswer,
) {
  const knowledge = fields.find(({ id }) => id === 'knowledge');
  if (!knowledge || answerFor(knowledge) !== 'profile') return [];
  const prerequisites = new Map([
    ['tools', 'pdf'],
    ['actions', 'read'],
  ]);
  const missing = fields.filter((field) => {
    const required = prerequisites.get(field.id);
    return (
      required &&
      knowledge.dependsOn.includes(field.id) &&
      ![answerFor(field)].flat().includes(required)
    );
  });
  return missing.length ? [...missing, knowledge] : [];
}

function AgentFieldEditor({
  field,
  initial,
  dependencies,
  apply,
  clear,
  editManual,
  guided,
}: EditorProps) {
  const officeText = useOfficeDialogText();
  const input = useId();
  const heading = useId();
  const formId = useId();
  const [answer, setAnswer] = useState(initial);
  const selected = Array.isArray(answer) ? answer : [];
  const options = field.options ?? [];
  const valid =
    field.kind === 'multiple'
      ? (!field.required || !!selected.length) &&
        selected.every((id) => options.some((option) => option.id === id))
      : typeof answer === 'string' &&
        (field.kind === 'text'
          ? (!field.required || !!answer.trim()) &&
            answer.length <= (field.limit ?? 12000)
          : options.some((option) => option.id === answer));

  const cannotChoose = field.kind !== 'text' && !options.length;
  const mayContinue = valid || (!!guided && cannotChoose);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const guidedIndex = guided?.index;
  useLayoutEffect(() => {
    if (guidedIndex !== undefined) titleRef.current?.focus();
  }, [guidedIndex]);

  return (
    <>
      <DialogHeader className='shrink-0'>
        <DialogTitle
          id={heading}
          ref={titleRef}
          tabIndex={guided ? -1 : undefined}
          className='office-agent-picker-title'
        >
          <FieldIcon field={field} />
          {field.field}
        </DialogTitle>
        <DialogDescription>
          {guided && (
            <span className='mr-2 font-semibold'>
              {guided.index + 1} / {guided.total} ·
            </span>
          )}
          {field.access === 'reduce'
            ? officeText('Vorhandenen Zugriff einschränken.', 'Reduce existing access.')
            : field.kind === 'multiple'
              ? officeText('Wähle passende Bausteine.', 'Choose building blocks.')
              : field.kind === 'select'
                ? officeText('Wähle eine Option.', 'Choose one option.')
                : officeText(
                    'Text für den Vorschlag bearbeiten.',
                    'Edit the draft proposal text.',
                  )}
        </DialogDescription>
      </DialogHeader>
      {field.id === 'model' && (
        <OfficeModelRecommendation purpose='operation' />
      )}
      <form
        id={formId}
        className='office-agent-picker-body -mx-6 min-h-0 flex-1 overflow-y-auto px-6'
        onSubmit={(event) => {
          event.preventDefault();
          if (mayContinue)
            apply(
              typeof answer === 'string' && (!guided || answer !== initial)
                ? answer.trim()
                : answer,
            );
        }}
      >
        {cannotChoose ? (
          <p>
            {officeText(
              'Kein Baustein zur Auswahl freigegeben.',
              'No options are authorized for this field.',
            )}
          </p>
        ) : field.kind === 'text' ? (
          <Textarea
            id={input}
            aria-labelledby={heading}
            aria-required={field.required}
            value={String(answer)}
            rows={5}
            maxLength={field.limit}
            onChange={(event) => setAnswer(event.target.value)}
          />
        ) : field.kind === 'select' ? (
          <RadioGroup
            aria-labelledby={heading}
            aria-required={field.required}
            value={String(answer)}
            onValueChange={(id) => {
              if (typeof id === 'string') setAnswer(id);
            }}
          >
            {options.map((option) => (
              <label key={option.id} className='office-agent-option'>
                <RadioGroupItem value={option.id} /> <span>{option.label}</span>
              </label>
            ))}
          </RadioGroup>
        ) : (
          <fieldset aria-labelledby={heading} className='grid min-w-0 gap-2'>
            {options.map((option) => (
              <label key={option.id} className='office-agent-option'>
                <Checkbox
                  checked={selected.includes(option.id)}
                  onCheckedChange={(checked) =>
                    setAnswer(
                      checked
                        ? options
                            .filter(
                              ({ id }) =>
                                id === option.id || selected.includes(id),
                            )
                            .map(({ id }) => id)
                        : selected.filter((id) => id !== option.id),
                    )
                  }
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
        )}
        {dependencies.length > 0 && (
          <p className='text-sm text-muted-foreground'>
            {officeText('Verknüpfte Einstellungen', 'Related settings')} ·{' '}
            {dependencies.join(', ')}
          </p>
        )}
        {field.access === 'reduce' && (
          <Button type='button' variant='link' onClick={editManual}>
            {officeText('Zugriff im Formular prüfen', 'Review access in the form')}
          </Button>
        )}
      </form>
      <DialogFooter className='shrink-0'>
        {guided && guided.index > 0 ? (
          <Button type='button' variant='outline' onClick={guided.back}>
            <ArrowLeft aria-hidden='true' /> {officeText('Zurück', 'Back')}
          </Button>
        ) : (
          <DialogClose render={<Button type='button' variant='outline' />}>
            <ArrowLeft aria-hidden='true' /> {officeText('Zurück', 'Back')}
          </DialogClose>
        )}
        {clear && (
          <Button type='button' variant='ghost' onClick={clear}>
            {officeText('Ausgangswert verwenden', 'Use original value')}
          </Button>
        )}
        <Button
          type='submit'
          className='office-agent-primary'
          form={formId}
          disabled={!mayContinue}
        >
          {guided
            ? officeText('Weiter', 'Continue')
            : officeText('Zum Vorschlag hinzufügen', 'Add to proposal')}
          <ArrowRight aria-hidden='true' />
        </Button>
      </DialogFooter>
    </>
  );
}
