import { PhoneOutgoing, ArrowRight } from 'lucide-react';
import { Link } from 'react-router';

const to = '/kaltakquise';
export function RoundBanner() {
  return (
    <Link
      to={to}
      className='flex items-center gap-4 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 hover:bg-primary/15'
    >
      <PhoneOutgoing className='size-5 shrink-0 text-primary' />
      <span className='grow'>
        <strong className='block text-base'>Kaltakquise</strong>
        <span className='text-sm'>
          DEMOMETAL · Firmen, Kontakte, Chancen und Nachfassrunden
        </span>
      </span>
      <ArrowRight className='size-5 shrink-0' />
    </Link>
  );
}
