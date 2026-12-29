import { useSubmission } from '@nocobase/app-client';
import {expandSection} from '#components/office/expand-section';
import {Switch} from '#components/ui/switch';
import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import { Fragment, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BriefcaseBusiness,
  Building2,
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  CircleUser,
  Copy,
  Eye,
  Mail,
  PencilLine,
  Plus,
  Save,
  Settings2,
  Tags,
  User,
  X,
} from 'lucide-react';
import { useCrmApi } from '../../components/crm/api.js';
import {
  preferenceConflict,
  usePreferenceWrite,
} from './office-preference-write.js';
import { Samples } from './office-samples.js';
export interface Entry {
  appearance?: {
    logo?: import('../../c-contract.js').ProfileLogo;
    icon: string;
    color: string;
    subtitle?: string;
    motif?: number;
  };
  bound?: boolean;
  inactive?: boolean;
  profileId: string;
  revision: number;
  name: string;
  kind: number;
  private: boolean;
}
const kinds = ['Vertrieb', 'Kanzleisuche', 'Wartung', 'Eigener Zweck'];
type Mode = 'new' | 'edit' | 'copy' | 'mail' | 'profiles';
export function Directory({
  entries,
  id,
  owner,
  logo,
  tools,
  account,
  role,
  count,
  close,
  select,
  reload,
  resolved,
}: {
  entries: Entry[];
  id: string;
  owner: string;
  logo: ReactNode;
  tools: ReactNode;
  account: string;
  role: string;
  count: number;
  close: () => void;
  select: (id: string) => void;
  reload: () => Promise<void>;
  resolved?: string;
}) {
  const api = useCrmApi();
  const writeAssignment = usePreferenceWrite(owner, 'office.r14.mail7');
  const order = ['Firma Nord', 'Firma Süd', 'Privat · Kanzlei', 'Werkstatt'];
  const rank = (e: Entry) =>
    order.includes(e.name) ? order.indexOf(e.name) : order.length;
  entries = [...entries].sort((a, b) => rank(a) - rank(b));
  const current = entries.find((e) => e.profileId === id);
  const [mode, setMode] = useState<Mode>('profiles');
  const [peek, setPeek] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState({
    name: '',
    kind: 0,
    private: false,
    blank: false,
  });
  const [source, setSource] = useState<Entry>();
  const submission = useSubmission({scope:JSON.stringify(['office-directory',owner,mode,source?.profileId,source?.revision])});
  const [dirty, setDirty] = useState(false);
  function open(next: Mode, item?: Entry) {
    setMode(next);
    setNote('');
    setDirty(false);
    setPeek(false);
    setSource(item);
    setDraft({
      name: item ? item.name + (next === 'copy' ? ' · Kopie' : '') : '',
      kind: item?.kind ?? 0,
      private: item?.private ?? false,
      blank: false,
    });
  }
  function back(exit = false) {
    if (busy || (dirty && !window.confirm('Änderungen verwerfen?'))) return;
    if (exit || mode === 'profiles') close();
    else open('profiles');
  }
  async function save() {
    const name = draft.name.trim();
    if (!name) return setNote('Bitte einen Namen eingeben.');
    if (
      entries.some(
        (p) =>
          p.name.toLowerCase() === name.toLowerCase() &&
          (mode !== 'edit' || p.profileId !== id),
      )
    )
      return setNote('Name bereits vergeben.');
    setBusy(true);
    try {
      const saved = await submission.run({
        expectedUserId: owner,
        action: mode,
        name,
        private: draft.private,
        ...(source
          ? { profileId: source.profileId, revision: source.revision }
          : { kind: draft.kind, blank: draft.blank }),
      }, async (operation,signal,input)=>{
        const {data}=await api<{data:Entry}>('systemSettings/officeDirectory','POST',input,operation,signal);
        if(signal.aborted||!data?.profileId||data.name!==name||data.revision!==(mode==='edit'?(source?.revision??0)+1:1)||
          (mode==='edit'&&data.profileId!==source?.profileId))throw Error('Unconfirmed profile change');
        return data;
      });
      if(!saved)return;
      setDirty(false);
      await reload();
      open('profiles');
    } catch {
      setNote('Profilstand und Namen prüfen.');
    } finally {
      setBusy(false);
    }
  }
  async function resolve(profile: string) {
    if (resolved || busy) return;
    setBusy(true);
    try {
      await writeAssignment(null, { profile });
      await reload();
    } catch (error) {
      if (preferenceConflict(error)) {
        setNote('Zuordnung inzwischen geändert. Bitte den aktuellen Stand prüfen.');
        await reload().catch(() => setNote('Zuordnung prüfen.'));
      } else setNote('Zuordnung prüfen.');
    } finally {
      setBusy(false);
    }
  }
  const editing = mode !== 'profiles' && mode !== 'mail';
  const path = [
    'Einstellungen',
    ...(mode === 'mail' ? ['Verbindungen', 'Zuordnung'] : ['Fachprofile']),
    ...(editing
      ? [
          mode === 'edit'
            ? 'Umbenennen'
            : mode === 'copy'
              ? 'Struktur kopieren'
              : 'Neues Profil',
        ]
      : []),
  ];
  const toggle = (k: 'blank' | 'private', label: string) => (
    <label className='row7 checkbox'>
      <Settings2 className='s8' />
      <span>{label}</span>
      <Switch


        aria-label={label}
        data-k={k}
        data-r9-control={'F7.field.' + k}
        checked={draft[k]}
        onCheckedChange={(checkedNow) => {
          setDraft({ ...draft, [k]: checkedNow });
          setDirty(true);
        }}
      />
    </label>
  );
  return (
    <section
      id='f7'
      className={peek ? 'view8' : ''}
      data-page8={editing ? 'profile' : mode}
      aria-busy={busy}
    >
      <div className='cap7' data-r9-part='header'>
        <div className='brand8'>
          {logo}
          <b>AI OFFICE</b>
        </div>
        <Button variant='ghost' type='button' data-office-action=''
          className='return8'
          data-f7='back'
          data-r9-control='F7.back'
          onClick={() => back()}
        >
          <ArrowLeft className='s8' />
          <span>Zurück</span>
        </Button>
        <nav
          className='crumb8'
          data-r9-part='path'
          aria-label='Aktueller Pfad'
          title={path.join(' › ')}
        >
          {path.map((n, i) => (
            <Fragment key={n}>
              {i > 0 && <ChevronRight className='s8' />}
              <span>{n}</span>
            </Fragment>
          ))}
        </nav>
        {tools}
        <Button variant='ghost' type='button' data-office-action=''
          className='profile7'
          data-f7='profiles'
          data-r9-control='F7.profiles'
          onClick={() => back()}
        >
          <BriefcaseBusiness className='s8' />
          <span>{current?.name ?? 'Mein Profil'}</span>
          <ChevronDown className='s8' />
        </Button>
        <Button variant='ghost' type='button' data-office-action=''
          className='close8'
          data-f7='close'
          data-r9-control='F7.close'
          onClick={() => back(true)}
          aria-label='Schließen'
        >
          <X className='s8' />
          <span>Schließen</span>
        </Button>
      </div>
      <div className='workspace7'>
        <div id='sheet7' data-r9-part='body' tabIndex={-1} inert={busy}>
          <div className='explain9' data-r9-part='impact'>
            {mode === 'profiles'
              ? 'Wähle die Firma oder den privaten Zweck für alle neun Bereiche.'
              : mode === 'mail'
                ? 'Die Zuordnung gilt für diese Nachricht.'
                : 'Dieses Fachprofil trennt Daten, Empfänger und Regeln von anderen Profilen.'}
          </div>
          {mode === 'profiles' ? (
            <>
              <h2>Fachprofil wechseln</h2>
              <p>
                Firma oder privater Zweck. Jeder Bereich hat eigene Daten und
                Rechte.
              </p>
              {entries.map((item, i) => (
                <div
                  className='bar7'
                  data-r9-part='entry14'
                  key={item.profileId}
                >
                  <Button variant='ghost' type='button' data-office-action=''
                    className='grow7'
                    data-f7='switch'
                    data-r9-control='F7.switch'
                    data-v={i}
                    aria-pressed={id === item.profileId}
                    disabled={item.inactive}
                    onClick={() => select(item.profileId)}
                  >
                    {item.private ? (
                      <CircleUser className='s8' />
                    ) : (
                      <Building2 className='s8' />
                    )}
                    <span>
                      {item.name}
                      {item.inactive?' · Inaktiv':id === item.profileId ? ' · aktiv' : ''}
                      <small className='meta14' data-r9-part='caption14'>
                        {item.private ? 'Privater Zweck' : kinds[item.kind]}
                      </small>
                    </span>
                    <i className='tick8'>
                      {id === item.profileId && <BadgeCheck className='s8' />}
                    </i>
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-f7='cloneProfile'
                    data-r9-control='F7.cloneProfile'
                    data-v={i}
                    disabled={item.inactive}
                    onClick={() => open('copy', item)}
                  >
                    <Copy className='s8' />
                    <span>Struktur kopieren</span>
                  </Button>
                </div>
              ))}
              <div className='bar7'>
                <Button variant='ghost' type='button' data-office-action=''
                  data-f7='profileNew'
                  data-r9-control='F7.profileNew'
                  className='hot'
                  onClick={() => open('new')}
                >
                  <Plus className='s8' />
                  <span>Profil anlegen</span>
                </Button>
                <Button variant='ghost' type='button' data-office-action=''
                  data-f7='profileEdit'
                  data-r9-control='F7.profileEdit'
                  disabled={!current}
                  onClick={() => open('edit', current)}
                >
                  <PencilLine className='s8' />
                  <span>Umbenennen</span>
                </Button>
                <Button variant='ghost' type='button' data-office-action=''
                  data-f7='mail'
                  data-r9-control='F7.mail'
                  disabled={!current}
                  onClick={() => open('mail')}
                >
                  <Mail className='s8' />
                  <span>Posteingang klären</span>
                </Button>
              </div>
              {order.some((name) => !entries.some((e) => e.name === name)) && (
                <div className='office-island office-settings r14-trial'>
                  <Samples
                    ownerId={owner}
                    finish={async (first) => {
                      await reload();
                      select(first);
                    }}
                  />
                </div>
              )}
            </>
          ) : mode === 'mail' ? (
            <>
              <h2>M-7 · unklarer Eingang</h2>
              <p>Eine Klärung, keine automatische Buchung.</p>
              {resolved ? (
                <p>
                  {resolved === id
                    ? 'Diesem Fachprofil einmalig zugeordnet.'
                    : 'Bereits anderweitig geklärt.'}
                </p>
              ) : (
                <div className='bar7'>
                  {entries.slice(0, 2).map((v, i) => (
                    <Button variant='ghost' type='button' data-office-action=''
                      key={v.profileId}
                      data-f7='resolve'
                      data-r9-control='F7.resolve'
                      data-v={i}
                      onClick={() => void resolve(v.profileId)}
                    >
                      <Building2 className='s8' />
                      <span>{v.name}</span>
                    </Button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <h2>
                {mode === 'copy' ? 'Nur Struktur kopieren' : 'Fachprofil'}
              </h2>
              <section
                className='band13'
                data-r9-part='band13'
                aria-label='Profil'
              >
                <h3 data-r9-part='label13'>Profil</h3>
                <div className='inside13' data-r9-part='inside13'>
                  <label className='row7 text'>
                    <Tags className='s8' />
                    <span>Name</span>
                    <Input
                      data-k='name'
                      data-r9-control='F7.field.name'
                      aria-label='Name'
                      type='text'
                      maxLength={140}
                      value={draft.name}
                      onChange={(e) => {
                        setDraft({ ...draft, name: e.target.value });
                        setDirty(true);
                      }}
                    />
                  </label>
                  {mode === 'new' && (
                    <>
                      <Disclosure
                        className='picker8'
                        data-field8='kind'
                        data-r9-control='F7.field.kind'
                      >
                        <CollapsibleTrigger data-r9-part='pick'>
                          <Settings2 className='s8' />
                          <span>Vorlage</span>
                          <b>{kinds[draft.kind]}</b>
                          <ChevronDown className='s8' />
                        </CollapsibleTrigger><CollapsibleContent keepMounted>
                        <div
                          className='picks8 pair8'
                          data-r9-part='choice'
                          role='group'
                          aria-label='Vorlage'
                        >
                          {kinds.map((k, i) => (
                            <Button variant='ghost' type='button' data-office-action=''
                              key={k}
                              data-f7='choose'
                              data-r9-control='F7.choose'
                              data-v={'kind|' + i}
                              aria-pressed={i === draft.kind}
                              onClick={(e) => {
                                setDraft({ ...draft, kind: i });
                                setDirty(true);
                                expandSection(e.currentTarget.closest('[data-slot=collapsible]'),false);
                              }}
                            >
                              <span>{k}</span>
                            </Button>
                          ))}
                        </div>
                      </CollapsibleContent></Disclosure>
                      {toggle('blank', 'Ohne Muster anlegen')}
                    </>
                  )}
                  {toggle('private', 'Privater Zweck')}
                </div>
              </section>
              <p>Kein Zugriff auf fremde Belege, Entwürfe oder Freigaben.</p>
            </>
          )}
        </div>
        <div className='rail7' data-r9-part='side'>
          <div className='sideTitle8' data-r9-part='preview'>
            <span className='mark8'>
              {current?.private ? (
                <User className='s8' />
              ) : (
                <Building2 className='s8' />
              )}
            </span>
            <div>
              <small>Fachprofil</small>
              <h2>{current?.name ?? 'Mein Profil'}</h2>
            </div>
          </div>
          {Object.entries({
            Zweck: kinds[current?.kind ?? 3],
            Rolle: role,
            Konto: account,
            Abläufe: count,
          }).map(([k, v]) => (
            <div key={k} className='detail7' data-r9-part='impact13'>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
      <div className='bottom7' data-r9-part='foot' role='status'>
        <div className='bar7'>
          <p>
            {note ||
              (dirty ? 'Ungesicherte Änderungen' : 'R14 · Lokale Simulation')}
          </p>
          <Button variant='ghost' type='button' data-office-action=''
            className='peek8'
            data-f7='peek'
            data-r9-control='F7.peek'
            onClick={() => setPeek(!peek)}
          >
            <Eye className='s8' />
            <span>{peek ? 'Zurück' : 'Vorschau'}</span>
          </Button>
          {editing && (
            <Button variant='ghost' type='button' data-office-action=''
              className='hot'
              data-f7='save'
              data-r9-control='F7.save'
              disabled={busy}
              onClick={() => void save()}
            >
              <Save className='s8' />
              <span>Übernehmen</span>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
