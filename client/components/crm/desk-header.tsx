import { createPortal } from 'react-dom';
import { PageHeader, type PageHeaderProps } from '#components/page-header';
import { useWorkspaceToolbar } from '../../layouts/components/workspace-toolbar.js';

export function DeskHeader({
  title,
  actions,
  desk,
  detail = false,
}: PageHeaderProps & { desk: 'profile-desk' | 'mail-desk'; detail?: boolean }) {
  const host = useWorkspaceToolbar(!detail, desk === 'mail-desk' ? 510 : 208);
  if (!host)
    return (
      <PageHeader title={title} titleInBreadcrumb={!detail} actions={actions} />
    );
  return (
    <>
      <h1 className='sr-only'>{title}</h1>
      {actions &&
        createPortal(
          <div className={desk + ' desk-tools flex min-w-0 items-center gap-2'}>
            {actions}
          </div>,
          host,
        )}
    </>
  );
}
