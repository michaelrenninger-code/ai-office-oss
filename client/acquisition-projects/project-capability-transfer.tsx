import { useId, useState } from 'react';
import { CopyPlusIcon } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import {
  copyProjectCapability,
  type Project,
  type ProjectProcess,
} from './project-definition.js';
import { ProjectChoice, ProjectSection } from './project-process-fields.js';
import type { acquisitionProjectText } from './project-text.js';

export function ProjectCapabilityTransfer({
  projects,
  target,
  change,
  text,
}: {
  projects: Project[];
  target: ProjectProcess;
  change: (process: ProjectProcess) => void;
  text: ReturnType<typeof acquisitionProjectText>;
}) {
  const id = useId();
  const [projectId, setProjectId] = useState('');
  const [step, setStep] = useState('');
  const [stepName, setStepName] = useState('');
  const [skillName, setSkillName] = useState('');
  const [copied, setCopied] = useState(false);
  const project = projects.find((item) => item.id === projectId);
  const source = project?.definition.process;
  const steps =
    source?.steps.filter((item) =>
      source.skills.some(({ name }) => name === item.skill),
    ) ?? [];
  const selected = steps.find((item) => item.name === step);
  const result =
    source && selected
      ? copyProjectCapability(target, source, step, stepName, skillName)
      : undefined;
  const conflict = selected && stepName.trim() && skillName.trim() && !result;
  if (!projects.length) return null;
  return (
    <ProjectSection label={text.transferTitle} hint={text.transferHint}>
      <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
        <ProjectChoice
          label={text.transferProject}
          values={projects.map((item) => item.id)}
          value={projectId}
          display={(item) =>
            projects.find(({ id }) => id === item)?.name ??
            text.projectUnavailable
          }
          blank={text.chooseProject}
          disabled={false}
          change={(value) => {
            setProjectId(value);
            setStep('');
            setStepName('');
            setSkillName('');
            setCopied(false);
          }}
        />
        {source && (
          <ProjectChoice
            label={text.transferStep}
            values={steps.map(({ name }) => name)}
            value={step}
            display={(item) => item}
            blank={text.chooseCapability}
            disabled={false}
            change={(value) => {
              setStep(value);
              setStepName(value);
              setSkillName(
                steps.find(({ name }) => name === value)?.skill ?? '',
              );
              setCopied(false);
            }}
          />
        )}
        {selected && (
          <>
            <Field className='min-w-0 gap-1'>
              <FieldLabel htmlFor={id + '-step'}>
                {text.transferStepName}
              </FieldLabel>
              <Input
                id={id + '-step'}
                maxLength={100}
                value={stepName}
                onChange={(event) => setStepName(event.currentTarget.value)}
              />
            </Field>
            <Field className='min-w-0 gap-1'>
              <FieldLabel htmlFor={id + '-skill'}>
                {text.transferSkillName}
              </FieldLabel>
              <Input
                id={id + '-skill'}
                maxLength={100}
                value={skillName}
                onChange={(event) => setSkillName(event.currentTarget.value)}
              />
            </Field>
          </>
        )}
      </div>
      {conflict && (
        <p role='alert' className='text-sm text-destructive'>
          {text.transferConflict}
        </p>
      )}
      {copied && (
        <p role='status' className='text-sm text-muted-foreground'>
          {text.transferred}
        </p>
      )}
      {selected && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={!result}
          className='justify-self-start'
          onClick={() => {
            if (!result) return;
            change(result);
            setStep('');
            setStepName('');
            setSkillName('');
            setCopied(true);
          }}
        >
          <CopyPlusIcon aria-hidden />
          {text.transferAction}
        </Button>
      )}
    </ProjectSection>
  );
}
