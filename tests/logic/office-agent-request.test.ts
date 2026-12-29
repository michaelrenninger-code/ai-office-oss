import { expect, it } from 'vitest';
import { proposeAgentFields } from '../../client/pages/settings/office-agent-request.js';

it('D2 resolves only unambiguous fields and options from this description', async () => {
  const options = [{ id: 'local', label: 'Auf dem Gerät' }];
  const common = {
    required: true,
    purpose: 'Test',
    access: 'edit' as const,
    defaultValue: null,
    dependsOn: [],
  };
  const description: Parameters<typeof proposeAgentFields>[1] = {
    status: 'description',
    object: 'agent',
    operation: 'create',
    expected: null,
    manualOnly: [],
    fields: [
      { ...common, id: 'name', field: 'Name', kind: 'text' },
      { ...common, id: 'model', field: 'Modell', kind: 'select', options },
    ],
  };
  const propose = (text: string) => proposeAgentFields(text, description);
  expect(await propose('Name = Einkauf A:B\nModell = Auf dem Gerät')).toEqual({
    name: 'Einkauf A:B',
    model: 'local',
  });
  options.push({ id: 'extra', label: 'Erweiterung' });
  expect(await propose('model=Erweiterung')).toEqual({ model: 'extra' });
  options[0].label = 'Erweiterung';
  await expect(propose('Modell = Erweiterung')).rejects.toThrow();
  options.pop();
  await expect(propose('Modell = extra')).rejects.toThrow();
  await expect(propose('Name = A\nname = B')).rejects.toThrow();
  await expect(propose('Name=A\nWerkzeuge=Postfach')).rejects.toThrow();
});
