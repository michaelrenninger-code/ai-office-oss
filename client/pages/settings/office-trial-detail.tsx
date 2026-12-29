import { useId, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function TrialSection({
  title,
  icon: Icon,
  communication,
  children,
}: {
  title: string;
  icon: LucideIcon;
  communication?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      className='trial-section'
      aria-labelledby={titleId}
      data-communication={communication || undefined}
    >
      <h5 id={titleId}>
        <Icon aria-hidden='true' />
        {title}
      </h5>
      <div className='trial-fields'>{children}</div>
    </section>
  );
}
