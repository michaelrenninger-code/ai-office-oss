import {Button} from '#components/ui/button';
import { useState } from 'react';
import { Link } from 'react-router';
import { Panel } from './office-recipe-sources.js';
import { topics } from './office-topics.js';
export function EditorContext({
  profileId,
  allowedAreas,
}: {
  profileId: string;
  allowedAreas?: number[];
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState(1);
  const areas = allowedAreas?.filter((i) => i > 0 && topics[i]?.length);
  const area = !areas || areas.includes(selection) ? selection : areas[0];
  if (!area) return null;
  return (
    <>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-f7='fContext'
        data-r9-control='F7.fContext'
        onClick={() => setOpen(true)}
      >
        Facheinstellungen
      </Button>
      {open && (
        <Panel title='Facheinstellungen' close={() => setOpen(false)}>
          <div className='bar7'>
            {topics.map(
              (items, index) =>
                index > 0 &&
                (!areas || areas.includes(index)) &&
                items[0] && (
                  <Button variant='ghost' data-office-action=''
                    type='button'
                    key={items[0].title}
                    data-f7='section'
                    data-v={index}
                    data-r9-control='F7.section'
                    aria-pressed={area === index}
                    onClick={() => setSelection(index)}
                  >
                    {items[0].title}
                  </Button>
                ),
            )}
          </div>
          <p>{topics[area][0].hint}</p>
          {topics[area].map((t, index) => (
            <Link
              key={t.title}
              className='r-row'
              data-f7='classic'
              data-r9-control='F7.classic'
              to={
                '/settings?' +
                new URLSearchParams({
                  profile: profileId,
                  area: String(area),
                  topic: String(index),
                }).toString()
              }
              target='_blank'
              rel='noopener'
            >
              {t.title} · in neuem Tab öffnen
            </Link>
          ))}
        </Panel>
      )}
    </>
  );
}
