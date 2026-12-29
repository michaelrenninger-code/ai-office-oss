import { useTranslation } from '@nocobase/i18n/client';
import { Info } from 'lucide-react';
import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#components/ui/dialog';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '#components/ui/field';
import { Input } from '#components/ui/input';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import { appearanceMessages } from '../locales/office-appearance.js';
import { useAppearanceDraft } from '../theme/theme-context.js';
import {
  COLOR_MODES,
  COLOR_WORLDS,
  FORM_SETS,
} from '../theme/theme-preferences.js';
import { themePresets } from '../theme/theme-presets.js';

export function AppearanceSettings({
  before,
  onFinish,
  locale,
}: {
  before?: ReactNode;
  onFinish?: () => void;
  locale?: string;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const draft = useAppearanceDraft();
  const language = locale ?? i18n.language;
  const messages = appearanceMessages(language);
  const copy = (key: keyof typeof messages) =>
    t('officeAppearance.' + key, {
      lng: language,
      defaultValue: messages[key],
    });
  return (
    <div
      className='grid min-w-0 items-start gap-4 lg:grid-cols-2'
      data-office-cluster='panel'
    >
      <Card>
        <CardContent>
          <FieldGroup>
            {before}
            <AppearanceChoices
              data-office-cluster='field'
              legend={t('appearance.mode', { defaultValue: copy('mode') })}
              value={draft.preferences.mode}
              onChange={(mode) => draft.change({ mode })}
              options={COLOR_MODES.map((value) => ({
                value,
                label: t('appearance.' + value, { defaultValue: copy(value) }),
              }))}
            />
            <AppearanceChoices
              data-office-cluster='field'
              legend={copy('color')}
              value={draft.preferences.color}
              onChange={(color) => draft.change({ color })}
              options={COLOR_WORLDS.map((value) => ({
                value,
                label: copy(value),
              }))}
            />
            <AppearanceChoices
              data-office-cluster='field'
              legend={copy('form')}
              value={draft.preferences.form}
              onChange={(form) => draft.change({ form })}
              options={FORM_SETS.map((value) => ({
                value,
                label: copy(value),
              }))}
            />
            <AppearanceChoices
              data-office-cluster='field'
              legend={copy('density')}
              value={draft.preferences.preset}
              onChange={(preset) => draft.change({ preset })}
              options={themePresets.map(({ id, labelKey }) => ({
                value: id,
                label: t(labelKey, { defaultValue: copy(id) }),
              }))}
            />
          </FieldGroup>
          <div
            className='mt-5 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 border-t pt-4'
            data-office-cluster='toolbar'
          >
            <Button
              type='button'
              aria-disabled={!draft.dirty}
              className='h-auto min-h-11 whitespace-normal'
              onClick={() => {
                if (!draft.dirty) return;
                draft.apply();
                onFinish?.();
              }}
            >
              {copy('apply')}
            </Button>
            <Button
              type='button'
              variant='outline'
              aria-disabled={!draft.dirty && !onFinish}
              className='h-auto min-h-11 whitespace-normal'
              onClick={() => {
                if (!draft.dirty && !onFinish) return;
                draft.cancel();
                onFinish?.();
              }}
            >
              {copy('cancel')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              onClick={() => {
                if (draft.canReset) draft.reset();
              }}
              aria-disabled={!draft.canReset}
              className='h-auto min-h-11 whitespace-normal'
            >
              {copy('reset')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              hidden={!draft.canUndo}
              aria-disabled={!draft.canUndo}
              onClick={() => {
                if (draft.canUndo) draft.undo();
              }}
              className='h-auto min-h-11 whitespace-normal'
            >
              {copy('undo')}
            </Button>
          </div>
        </CardContent>
      </Card>
      <AppearancePreview copy={copy} data-office-cluster='panel' />
    </div>
  );
}

function AppearancePreview({
  copy,
}: {
  readonly copy: (key: keyof ReturnType<typeof appearanceMessages>) => string;
}): ReactElement {
  const inputId = useId();
  const [example, setExample] = useState('');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy('preview')}</CardTitle>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue='overview'>
          <TabsList aria-label={copy('preview')}>
            <TabsTrigger value='overview'>{copy('overview')}</TabsTrigger>
            <TabsTrigger value='details'>{copy('details')}</TabsTrigger>
          </TabsList>
          <TabsContent
            value='overview'
            className='space-y-3 rounded-xl border bg-background p-3'
          >
            <p className='text-sm font-medium'>{copy('exampleTitle')}</p>
            <Field>
              <FieldLabel htmlFor={inputId}>{copy('exampleInput')}</FieldLabel>
              <Input
                id={inputId}
                value={example}
                onChange={(event) => setExample(event.target.value)}
              />
            </Field>
            <p className='flex items-center gap-2 rounded-md bg-(--ai-office-surface-info) p-2 text-(--status-info)'>
              <Info aria-hidden className='size-4 shrink-0' />
              {copy('exampleNotice')}
            </p>
            <Dialog>
              <DialogTrigger render={<Button />}>
                {copy('exampleButton')}
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{copy('exampleDialog')}</DialogTitle>
                </DialogHeader>
                <p className='break-words text-muted-foreground'>
                  {example || copy('exampleTitle')}
                </p>
              </DialogContent>
            </Dialog>
          </TabsContent>
          <TabsContent
            value='details'
            className='rounded-xl border bg-muted p-3 text-sm text-muted-foreground'
          >
            {example || copy('exampleTitle')}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

interface ChoicesProps<T extends string> {
  readonly legend: ReactNode;
  readonly value: string;
  readonly disabled?: boolean;
  readonly onChange: (value: T) => void;
  readonly options: readonly { value: T; label: ReactNode }[];
}

export function AppearanceChoices<T extends string>({
  legend,
  value,
  disabled,
  onChange,
  options,
}: ChoicesProps<T>): ReactElement {
  const id = useId();
  return (
    <FieldSet>
      <FieldLegend id={id} variant='label'>
        {legend}
      </FieldLegend>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={(selected) => {
          const option = options.find((item) => item.value === selected);
          if (option) onChange(option.value);
        }}
        disabled={disabled}
        className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-1.5'
      >
        {options.map((option) => (
          <Field
            key={option.value}
            orientation='horizontal'
            className='relative min-h-11 min-w-0 items-center rounded-lg bg-muted/50 px-3 py-2 has-aria-checked:bg-accent has-aria-checked:text-accent-foreground'
          >
            <RadioGroupItem value={option.value} id={`${id}-${option.value}`} />
            <FieldLabel
              htmlFor={`${id}-${option.value}`}
              className='min-w-0 flex-1 cursor-pointer self-stretch font-normal wrap-anywhere'
            >
              {option.label}
            </FieldLabel>
          </Field>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}
