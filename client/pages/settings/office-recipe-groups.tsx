import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { useState } from 'react';
import { Panel } from './office-recipe-sources.js';
import {
  writableFolder,
  type Recipe,
  type AddressGroup,
} from './office-recipe.js';
type Props = { draft: Recipe; update: (d: Recipe) => void };
const contacts = [
  'einkauf@example.org',
  'nord@example.org',
  'team@example.org',
  'buch@example.org',
];
const parse = (s: string) =>
  s
    .toLowerCase()
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map((a) => (a.includes('@') ? a : '@' + a));
export function AddressGroups({
  draft,
  update,
  shared,
}: Props & { shared: AddressGroup[] }) {
  const [edit, setEdit] = useState<{
    old: string;
    name: string;
    text: string;
    shared: boolean;
  }>();
  const [selection, setSelection] = useState<string[]>();
  const [search, setSearch] = useState('');
  const [warning, setWarning] = useState('');
  const groups = draft.groups ?? [],
    senders = Array.isArray(draft.values.senders) ? draft.values.senders : [];
  const members = parse(edit?.text ?? '');
  function start(g?: AddressGroup) {
    setEdit({
      old: g?.name ?? '',
      name: g?.name ?? String(draft.values.groupName ?? ''),
      text: g?.members.join(', ') ?? String(draft.values.members ?? ''),
      shared: g?.shared ?? false,
    });
    setWarning('');
    setSelection(undefined);
  }
  function save(g: AddressGroup, old = '') {
    const name = g.name.trim();
    if (
      !name ||
      name.length > 100 ||
      /^(constructor|prototype|__proto__)$/i.test(name) ||
      groups.some(
        (v) => v.name !== old && v.name.toLowerCase() === name.toLowerCase(),
      ) ||
      (!old && groups.length >= 30)
    ) {
      setWarning('Eindeutigen Gruppennamen wählen.');
      return;
    }
    if (
      !g.members.length ||
      g.members.length > 50 ||
      new Set(g.members).size !== g.members.length ||
      g.members.some(
        (a) =>
          a.length > 180 || !/^[^@\s]*@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(a),
      )
    ) {
      setWarning('Adressen oder Domänen ohne Wiederholung eingeben.');
      return;
    }
    const selected = senders.filter((n) => n !== old);
    if (!old || senders.includes(old)) selected.push(name);
    update({
      ...draft,
      groups: [...groups.filter((v) => v.name !== old), { ...g, name }],
      values: {
        ...draft.values,
        senders: selected,
        groupName: '',
        members: '',
      },
    });
    setEdit(undefined);
    setWarning('');
  }
  return (
    <>
      <Button variant='ghost' type='button' data-office-action='' data-control-id='addGroup' onClick={() => start()}>
        Neue Gruppe
      </Button>
      {groups.map((g) => (
        <Button variant='ghost' type='button' data-office-action=''
          key={g.name}
          data-control-id='editGroup'
          onClick={() => start(g)}
        >
          {g.name} bearbeiten
        </Button>
      ))}
      {shared
        .filter(
          (g) =>
            !groups.some(
              (other) => other.name.toLowerCase() === g.name.toLowerCase(),
            ),
        )
        .map((g) => (
          <Button variant='ghost' type='button' data-office-action=''
            key={g.name}
            data-control-id='useGroup'
            onClick={() => save({ ...g, shared: false })}
          >
            {g.name} übernehmen
          </Button>
        ))}
      {!edit && warning && <p role='alert'>{warning}</p>}
      {edit && (
        <Panel
          title={selection ? 'Kontakte auswählen' : 'Adressen'}
          close={() =>
            selection ? setSelection(undefined) : setEdit(undefined)
          }
        >
          {selection ? (
            <>
              <label>
                Kontakte suchen
                <Input
                  type='search'
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              {contacts
                .filter((a) => a.includes(search.trim().toLowerCase()))
                .map((a) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={a}
                    data-control-id='contact'
                    aria-pressed={selection.includes(a)}
                    onClick={() =>
                      setSelection(
                        selection.includes(a)
                          ? selection.filter((x) => x !== a)
                          : [...selection, a],
                      )
                    }
                  >
                    {a}
                  </Button>
                ))}
              <Button variant='ghost' type='button' data-office-action=''
                onClick={() => {
                  setEdit({ ...edit, text: selection.join(', ') });
                  setSelection(undefined);
                }}
              >
                Auswahl übernehmen
              </Button>
            </>
          ) : (
            <>
              <label>
                Gruppenname
                <Input
                  maxLength={100}
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                />
              </label>
              <label>
                Adressen oder Domänen
                <Input
                  value={edit.text}
                  onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                />
              </label>
              {[...new Set(members)].map((a) => (
                <Button variant='ghost' type='button' data-office-action=''
                  key={a}
                  data-control-id='removeMember'
                  onClick={() =>
                    setEdit({
                      ...edit,
                      text: members.filter((x) => x !== a).join(', '),
                    })
                  }
                >
                  {a} ×
                </Button>
              ))}
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='contactsOpen'
                onClick={() => {
                  setSearch('');
                  setSelection(members);
                }}
              >
                Kontakte durchsuchen
              </Button>
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='shareGroup'
                aria-pressed={edit.shared}
                onClick={() => setEdit({ ...edit, shared: !edit.shared })}
              >
                Nach dem Speichern im Fachprofil anbieten
              </Button>
              {warning && <p role='alert'>{warning}</p>}
              <Button variant='ghost' type='button' data-office-action=''
                onClick={() =>
                  save(
                    { name: edit.name, members, shared: edit.shared },
                    edit.old,
                  )
                }
              >
                Gruppe übernehmen
              </Button>
            </>
          )}
        </Panel>
      )}
    </>
  );
}
export function Storage({
  draft,
  update,
  segment = false,
}: Props & { segment?: boolean }) {
  const [warning, setWarning] = useState('');
  const v = draft.values;
  function patch(changes: Recipe['values']) {
    setWarning('');
    update({ ...draft, values: { ...v, ...changes } });
  }
  function create() {
    const value = String(v.segment).trim(),
      folder = String(v.folder) + '/' + value;
    const folders = Array.isArray(v.folders) ? v.folders : [];
    if (!writableFolder(v)) {
      setWarning('Ziel nur lesbar.');
      return;
    }
    if (
      !value ||
      /[{}/\\:*?"<>|]/u.test(value) ||
      /^\.+$/.test(value) ||
      folder.length > 140 ||
      folders.length >= 50 ||
      folders.some((f) => f.toLowerCase() === folder.toLowerCase())
    ) {
      setWarning('Eindeutigen gültigen Ordnernamen wählen.');
      return;
    }
    patch({
      folders: [...folders, folder],
      folder,
      segment: '',
      folderSearch: '',
    });
  }
  return (
    <>
      {segment ? (
        <Button variant='ghost' type='button' data-office-action='' data-control-id='addFolder' onClick={create}>
          Unterordner anlegen
        </Button>
      ) : (
        <>
          <Button variant='ghost' type='button' data-office-action=''
            data-control-id='storage'
            onClick={() =>
              patch({
                storage:
                  v.storage === 'Gesperrte Ablage'
                    ? 'Musterablage'
                    : 'Gesperrte Ablage',
              })
            }
          >
            {v.storage || 'Musterablage'}
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            data-control-id='drive'
            onClick={() =>
              patch({ drive: v.drive === 'Persönlich' ? 'Team' : 'Persönlich' })
            }
          >
            {v.drive || 'Team'}
          </Button>
          {!writableFolder(v) && <p role='alert'>Ziel nur lesbar.</p>}
        </>
      )}
      {warning && <p role='alert'>{warning}</p>}
    </>
  );
}
