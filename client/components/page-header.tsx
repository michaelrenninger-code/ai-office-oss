import type { ReactElement, ReactNode } from 'react';

export interface PageHeaderProps {
  readonly title: ReactNode;
  /** The shell already supplies the identical title from the sm breakpoint. */
  readonly titleInBreadcrumb?: boolean;
  /**
   * A short line about the page. On a phone it shows at most two lines, so the first screen reaches the page's content
   * (mobile.md M1.1); wider screens show all of it. Keep what the user must read elsewhere, such as an `Alert`.
   */
  readonly description?: ReactNode;
  /** A small label above the title, such as the workspace or section. Shown from 640px up; phones leave it out. */
  readonly eyebrow?: ReactNode;
  /**
   * Page-level actions, beside the title so a phone does not spend a row on them. On a phone the title keeps at least
   * 12rem: one primary action fits beside it, while several actions wrap together onto one row under the title instead
   * of squeezing it. Keep one primary action and put the rest in a menu.
   */
  readonly actions?: ReactNode;
}

/** The heading of a page: its only `h1`, an optional description, and the actions that apply to the whole page. */
export function PageHeader({
  actions,
  description,
  eyebrow,
  titleInBreadcrumb = false,
  title,
}: PageHeaderProps): ReactElement {
  return (
    <header
      data-office-region='heading'
      className='flex flex-wrap items-start justify-between gap-2 sm:items-center sm:flex-nowrap'
    >
      <div
        className={
          titleInBreadcrumb && !description && !eyebrow
            ? 'min-w-48 flex-1 sm:sr-only'
            : 'min-w-48 flex-1 sm:min-w-0 sm:flex-initial'
        }
      >
        {eyebrow ? (
          <div className='mb-1 hidden items-center gap-2 text-xs font-medium text-muted-foreground sm:flex'>
            {eyebrow}
          </div>
        ) : null}
        <h1 className='font-heading text-xl font-semibold tracking-tight break-words md:text-2xl'>
          {title}
        </h1>
        {description ? (
          <p className='mt-1 line-clamp-2 max-w-2xl text-sm leading-snug text-muted-foreground sm:line-clamp-none'>
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div
          data-office-region='actions'
          className='flex max-w-full flex-wrap items-center gap-1.5 sm:shrink'
        >
          {actions}
        </div>
      ) : null}
    </header>
  );
}
