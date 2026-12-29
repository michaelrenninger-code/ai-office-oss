// Source census. A JSX call site is a candidate, never proof that a role can
// see the element. Keep unresolved leaves visible in the strict release gate.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { parsers } from 'prettier/plugins/typescript';
import { viewImpact } from './office-view-impact.mjs';
import postcss from 'postcss';

const read = (file) => readFileSync(file, 'utf8');
const surfaces = new Set(
  [
    ...read('client/theme/themes/surfaces.css').matchAll(
      /--ai-office-surface-([\w-]+):/g,
    ),
  ].map((m) => m[1]),
);
// Versioned source catalogue. Named composites carry a default into their
// own unstyled HTML layout only. Unknown React components, dynamic roles and
// design literals must remain independently visible at the release gate.
const catalogVersion = 6;
const composites = {
  border: `Separator SeparatorPrimitive`,
  page: `
    ChatEntry OfficeChat ChatSession ChatLayout
    CrmMailPage InboxLayout InboxWorkspace
    AcquisitionProjectWorkspace AcquisitionWorkspace AgentChatPage AgentPage AgentsOverview AppClientRoot AppLayout
    AppearancePreview AuthPage AuthSplitLayout AuthenticatedOfficeDesk CapturePage
    CrmFrame CrmMailAccountsPage CrmMailWorkspace CrmStyledPage Dashboard
    DemoModeSettings Directory Explorer ForgotPasswordPage GuidancePage InboxPage
    MailAccountsPage MailAccountsContent MailboxAccountsJourney MailWorkspacePage OfficeDesk OfficeDeskView OfficeFlows OfficeHome
    Page PersonalSettingsHomePage ReportsPage RequiredPageLayout ResetPasswordPage
    SavedWorkspace StandalonePageLayout UsersPage WorkViews
  `,
  navigation: `
    CategoryIcon InboxRail
    AiOfficeLogo AiOfficeMark AppBrand AppSidebar AppSidebarFooter BreadcrumbEllipsis
    BreadcrumbPage CompanyCrumb DetailBack DirectoryStrip NavigationGroup NavigationItem
    MailboxAccountsLink NavigationPin NavigationSection NavigationSubItem OfficeNavigation PageBack Pages ProfileShortcut
  `,
  heading: `
    InboxWorkspaceHeader SortableHead DeskHeader DetailKind EmailHeading FieldTitle HeaderActionSlot OfficeModuleHeader
    RecordHead TabHeading TrialHeader
  `,
  toolbar: `
    PageControls RelatedActions RelatedRecordActions MailRecordShortcuts
    Workplace WorkplaceActions DiagramToolbar
    ActionHost ApprovalActions BoardApprovalActions CaptureTabs ChoiceList Choices
    CommentActions Controls CrmInboxTabs DetailTabBar EditorChoices EditorContext Filters
    LinkTabs MoreActions NodeConfigurationActions OfficeEditorMode Options PromptTools
    RecordChoices RowActions SearchRow StateControls StructureChoices TabRow Tabs
    TabsPrimitive.List TabsPrimitive.Root TimeChoices Tools UserActions ViewOptions
  `,
  control: `
    Choice ProjectChoice ReviewPredecessor CountryChoice FlowProfileChoice OfficeOriginalRecord MultiChoice PlaceChoice SearchableMultiChoice
    SubdivisionChoice TableChoice WorkspaceChoice
    LinkedIcon SortIcon ModeIcon
    AdjustTurns ApprovalChips AuthFormSubmit AutoLoadMore ButtonGroup Clarify BoundClarification ClearRoutes CommandItem
    CommandPrimitive.Item Configure ConvertFromVerdict Copyable Correction FilterChip
    FollowUpOption ForwardSelection Launch MailReview NumberSwitch OfficeDirectOption OriginalCopy
    PrimaryStar ProfileMailReview RadioPrimitive.Root Release Repair ReviewEntry
    RowActionItem SenderVote SignatureAction StageBar StartTrial StepRow TabsPrimitive.Tab
    TaskLinkChips TaskSearchChip ToastClose ToastPrimitive.Close Transfer TransferCheck
    TransferChoices
  `,
  field: `
    ProjectInputControl CatalogPicker
    TrialOutcomeFilter
    NativeRecordPicker RelationPicker RecordChoice
    ContactList ContactListDraft ContactListRow EvidenceDate EvidenceDocument EvidenceInstant EvidenceZone EvidenceList OfficeEvidenceInput ProfileColumnSettings MeasureOptions
    AppForm Calendar CalendarPicker ClockPicker TimeWheel CodeDisplay CodeEntry ColumnFilter
    CommandInput CommandPrimitive.Input CommentEditor DateTimeInput EditablePreview
    TextEntry Control EditableValue EmailDraft EmailStep FileDropZone FlowChoicePicker InlineField
    MentionTextarea MonthPicker NativeBindingForm NewContact OfficeCalendarTarget
    OfficeChoiceQuestion OfficeRecipientEntry OfficeTime PasswordInput PasswordLoginForm
    PasswordResetForm PasswordResetRequestForm RecipientDraftForm RecordMultiPicker
    RecordPicker RecordValueFilter ReplyBox StepMail StepRoutes TimeColumn UploadZone ValueFilter
    label legend optgroup option
  `,
  tile: `
    OfficeHomeContent EntryArt
    ProfileTile CachedIcon WhatsAppLogo
    AuthBrand BrandWatermark CompanyMark DotPattern FileThumbnail MappingChoiceCard
    ProfileMark Scene StartingItem Swatch
  `,
  card: `
    EntryCard FirstStep Practice AttentionCard AgentCard BlueprintEntry CaptureCard CardContent CardDescription CompanyCard
    ContactItem DataTableCard DealCard FileChip InboxBlock LeadCard PlanCard ReportCard
    SettingsCard SignalsCard SuggestionCard TaskCards
  `,
  dialog: `
    Calculation ScopedCalculation
    BoundStartHistory
    MailSupport MailSupportEntry DiscardGuard HostedRouteOverlay ImagePreview OfficeNativeConfirmation
    OwnDiscardQuestion ReviewDialog RouteOverlay RouteOverlayFrame RouteOverlayHost
    Window
  `,
  drawer: `
    ProfileSheet SheetFooter SheetHeader
  `,
  popover: `
    NavigationPopover CommandGroup CommandList CommandPrimitive.Empty CommandPrimitive.Group
    CommandPrimitive.List CommandPrimitive.Separator CommandShortcut ContextMenuShortcut
    DropdownMenuShortcut FilterSubmenu
  `,
  assistant: `
    Transcript PlainText ReviewText PickText
    ContactIntent ContactIntentDraft ProfilePlanParts DeveloperStages ProfilePlanner
    PlannerSession ProfileSourceDecisions SourceDecisionSession ReplySession
    AgentGuidedSelection AgentHistory AgentIcon AgentImpactReview AgentReply
    AgentSentence AgentSourceComparison AgentUses AgentView AgentWords AiRowMark
    AiStateIcon AssistantAvatar AssistantModelSetup BoundMailChat BoundOrderChat
    CompanyChatEntry CompanyProposal CompanyRequest Conversation ConversationBody
    ConversationList ConversationPane Conversations DeveloperRequest EditorChat Guidance
    LastMessage LiveLine MailChat OfficeAgentBuilder OfficeAgentProposal
    OfficeConversation OrderChat ProfileReply SearchAnswer SettingsContextHelp
    SettingsQuestion StartingPoint UserBubble VoiceAdvice WorkAgentSetup
  `,
  warning: `
    AlertDescription AlertTitle BelegPriceIssue CaptureNotice NeedsModel
    QuarantineMessage TriangleAlertIcon
  `,
  error: `
    AiFailure OctagonXIcon ReadFailure
  `,
  info: `
    OriginalMessageText ReviewValue
    FormulaValue
    CapacityCount OfficeOriginalDetails ReadableEvidence RevisionAccess
    OfficeModelRecommendation FileTextIcon
    DecisionLabel SessionPreparation SymbolIcon StepIcon FlowIcon RecordIcon
    AiStateTag AiStatusWord ApprovalComparison ApproverRuleSummary BadgeCount CaseProgress Checked Clock
    CrmListFeedback Empty EmptyBlock EmptyContent EmptyDescription EmptyHeader EmptyMedia
    EmptyTitle EmptyView EntryBadge EvaluationStatus KindIcon KindTag ListFeedback
    ListFeedbackActions MailCount MappingSummary MessageKind Metric NullableTag
    OfficeProgress OfficeState Outcome OutcomeIcon PlanTracker PoolTag PrepStatus
    ProbeOutcome Progress Progress.Root ProgressPrimitive.Root ProgressPrimitive.Value
    ProgressTrack ReachTags ReadinessCheck RefreshIndicator ResultIcon ReviewStatus
    ScheduleClock SecurityStatus SendStatus SettingsLoading SignalTypeTag SignalsStatus
    StatusLine SubEntryBadge TabCount Tag TaskProgress Toast ToastContent
    ToastDescription ToastIcon ToastList ToastPrimitive.Content
    ToastPrimitive.Description ToastPrimitive.Viewport ToastTitle ToastViewport
  `,
  muted: `
    AfterSlash ChangeValue CommentTime DateMark FadingText FoldingText Highlight
    LengthHint LongTextPeek Meta Name OldValue RecordTimes Relevance SentAt StepValue
    TruncatedText UserName Value
  `,
  panel: `
    ProjectFollow ProjectTaskLinks ProjectCapabilityTransfer AcquisitionProjectChat ProjectThread ProjectRuns ProjectSection EntryList
    PreviewReview CampaignResults ProjectEditor ProjectManagement ProjectResources
    InboxList InboxWorkspaceDetail OfficeOriginalPicker
    LinkedRows ArchiveContents CompanyArchive CompanyArchiveReader CompanyDocumentArchive BusinessRecordSchema BusinessRecords BusinessRelationMapping FormulaReport MailOrigin MailPlanAside MailRecordAside NativeOriginal OfficeBusinessRecordLinks OfficeFormulaRecord PersonalFormulaReports PreviousFormula ProjectReviewSetting RelatedBusinessRecords ReviewPages
    CalculationList CalculationSetup FindingText
    PrivateContacts BoundStart BusinessReviewDetails CaseRehearsal CaseSource CaseUsage LocalProfile
    OfficeCapacityExtension OfficeCapacityOverview OfficeEvidenceReadback SenderTrial
    CaseBriefing CaseModule CaseMappingForm CaseQuestions DeveloperPreparation PdfReview
    SearchPanel DiagramConnection Session
    AcquisitionChronology AcquisitionCompany AcquisitionContact AcquisitionGoal
    AcquisitionReports ActionPreviewDetails Activity ActivityReport AddressGroups
    AdoptionReview AppliedRules ApprovalBoundary ApprovalEvent ApprovalItem ApproversNow
    AssignedMailAttachments AssignedMailContent AssignedMailRow AttachmentList Attachments AuthMethods
    AvailableJobs Bars BaseEdge Batch BelegOrigin BindingAccess BoardColumn Body
    BoundEvidenceReview BoundHistory BoundLaunch CalendarTargetPanel Capabilities
    CaptureReview CardBody CasePanel CaseRecovery Catalog Change CheckProposal
    Collapsible CollapsiblePrimitive.Root ColleaguesMail CommentAvatar CommentExcerpt
    CommentFiles CommentThread CommentUploads CommercialPolicyReview CommercialResults
    CompanyInfo CompanyKnowledgeSources CompanyName CompanyPeople CompanySignals
    ContactReach ControlList ControlContents VerifiedControl ConversionPlan CountryCost CountryCostRequest CountryList
    CycleReport DataTypes DealContacts DealTerms DealUpdates DecisionDetail DecisionList
    DecisionReceipt Designer DetailColumns DeviceApproval DiagramState Differences
    DirectoryHistory DirectoryTotals DocumentProbe ScopedDocumentProbe DossierReview DownloadFallback
    DraftReadback Drafts EarlierMail Editor EditorAddresses EditorDesign EditorLogo
    EditorTypes Effective EntityDetail EntityList EvaluationFeedEntry EvidenceReview
    EvidenceView Example ExampleRun Expanded FactItem FadePreview FeedbackForm FileCards
    FilePreviewContent FileView FilterReview Findings FlowDiagram FlowDiagramStep
    FlowDiagramTransitionNotes FlowMappingRow FlowRules FocusRoom FormerContacts Frame
    GuidanceForm Handle History ProfileHistory HistoryChanges HistoryEntry HistoryFeed ImpactList
    ImportReview ImportSettings ImportSource ImportedTaskAdoption Inbox InboxDecision
    InfoGroup InfoRow InsightMenu Inventory Invitations InviteResults Journey
    KnowledgeReview LatestSignalRow LeadDetail LeadDuplicates Library LifecycleDiagram
    LongText MailEvent MailPlanEntry MailProposal BoundMailProposal ReadyMailProposal MailScale Mapping MappingPath
    MappingProof MappingStructure Markdown MarkdownPreview MergedLead MessageRow
    MessageSummary MiniMap ModuleMail ModuleResults Modules NextEditor NextEvidence Numbers
    OfficeBStartCatalog OfficeControl OfficeDraftDifference OfficeInstructionReview
    OfficeOpenXmlDownloadFallback OfficeOpenXmlPreview OfficeOrderDocument
    OfficeOrderPreview OfficeOrderQuestion OfficeOrderReceipt OfficeOutputs OfficePath
    OfficePreview OfficeQuestion OfficeQuestionFrame OfficeRouteTrial OfficeSample
    OfficeSource OfficeSteps OfficeStructure OfficeTrial OpportunityContacts OrderDetails
    OrderReview OutcomeBox Participants Pattern PendingInvitations PersonalCampaignEntry
    PlanReview PlanStep PlannedTask PoolEvent PostedCommentFiles PreferenceImpactReview
    PrepFeedEntry Preview PreviewBody PreviewCheck Previewed PriceProposal PrivateImport
    Probes ProfileChart ProfileEditor ProfileRules ProfileTargets ProposalReview
    ProposedApprovals ProviderProbe QuietHours ReactFlow ReactMarkdown ReaderImport
    ReasonBars ReasonsReport Receipt Receivables RecipeProbe RecordAttachments RecordForm
    RecordMailContent RecordPane RecordPaneFrame RecoveredRun Recovery RelatedItem
    RelatedList ResultList ResultSettings Results RevenueReport Review ReviewChain
    ReviewFeedEntry RevisionReview RoleChecks RoleList SafeImage Samples Section
    SecurityConfiguration SettingDetails SettingsForm SettingsProfiles SetupReadiness
    SetupSummary SharedCompanies SignalEvent SkillBody SourceReview Sources StartHistory
    StepBrief StepStructure Storage TabsContent TaskAdoption TaskCheck TaskEvent
    TaskGroups TaskList TaskRow Team ThreadLine Timeline TransferConnections TrendChart
    TrialForm TrialHistory TrialReceipt TrialSection UploadItemBody VerdictList
    VersionReview WebResearch Webhook WhatsAppEvent WhatsAppMessages WinterRound
    WorkInsights audio caption dd dl dt iframe img kbd li ol tbody td th thead tr ul
    video
  `,
};
const lookup = new Map();
for (const [cluster, names] of Object.entries(composites)) {
  for (const name of names.trim().split(/\s+/)) {
    if (lookup.has(name)) throw new Error('Duplicate cluster for ' + name);
    lookup.set(name, cluster);
  }
}
const roles = [
  ['error', /Error|Failure|Denied/],
  ['warning', /Alert$|Notice|Banner/],
  ['info', /Badge|Indicator|Status|Spinner|Loading|Skeleton/],
  ['assistant', /Assistant|Conversation|AgentPanel|Composer/],
  ['tile', /Tile|ProfileMark/],
  ['field', /Field|Label|DatePicker|OfficeDate|Select$/],
  ['control', /Link$|Action$/],
  ['panel', /Disclosure|CollapsibleContent|^Row$|^List$|^fieldset$/],
  ['navigation', /^(nav|Sidebar|Breadcrumb|NavigationMenu)/],
  ['drawer', /Drawer|Sheet/],
  ['dialog', /Dialog|Portal|Modal/],
  ['popover', /Menu|Popover|Tooltip|HoverCard|Combobox/],
  [
    'field',
    /^(Input|Textarea|NativeSelect|Select|DatePicker|ValidatedInput|input|textarea|select)/,
  ],
  ['control', /Button|Switch|Checkbox|RadioGroup|Toggle|Trigger|^button$|^a$/],
  ['heading', /Header|Title|^header$|^h[1-6]$/],
  ['toolbar', /Toolbar|Pagination|Filters|TabList|TabsList/],
  ['card', /^Card|^article$/],
  ['panel', /Panel|^section$|^aside$|Table|^table$|^form$/],
  ['page', /^main$|PageContainer|RouteChildPage/],
];
const imports = new Map();
const aliases = new Set();
const inventory = [];
const registrations = [];
const exceptions = [];
const cssDirect = [];
const localColor =
  /#[\da-f]{3,8}\b|\b(?:rgb|hsl|hwb|lch|oklch|lab|oklab|color)a?\(|\b(?:fill|stroke|bg|text|border)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)/i;
function owner(file) {
  if (file.startsWith('client/components/ui/')) return 'shadcn';
  if (file.startsWith('client/overrides/'))
    return file.split('/').slice(2, 4).join('/');
  if (file.startsWith('client/extensions/')) return file.split('/')[2];
  if (file.startsWith('client/theme/')) return 'theme';
  return 'application';
}
// A declaration's purpose and its compliance are separate. A recorded
// illustration, fallback or category paint still blocks --strict until it
// has a verified central definition or an approved exception.
const paintRoles = [
  ['artwork', /--scene-|office-scene|mask-image/],
  [
    'category',
    /--desk-tone|--chip-tone|--office-industry-|data-classification|--chart-/,
  ],
  ['scrim', /scrim|backdrop|mask|bubble12/],
  ['error', /light-error|bad\]|severity(?!\[)|destructive|feedback-error/],
  [
    'warning',
    /warning|light-warning|auditWarn|auditWash|wait\]|feedback-warning/,
  ],
  ['success', /light-success|good\]|confirmed=true|feedback-success|^--d[gm] /],
  ['focus', /focus|outline|--ring/],
  ['hover', /:hover|--hover|hot13/],
  ['selected', /aria-pressed|aria-current|selected|--active|--desk-choice/],
  ['border', /border|outline|--line|--auLine|--hair|--desk-line|divider/],
  ['shadow', /shadow|--lift|--float|--auLift|--glow/],
  [
    'assistant',
    /assistant|--ai-office-ai-|\.ai\b|aAI|--v[ha] |--vio|lilac|purple|--ki13|--hue14|audit|auAlt|#dev12|\.chat/,
  ],
  ['field', /input|textarea|field|--well13/],
  [
    'control',
    /button|switch|--paint|--blend|--tint|--mist|--r8primary|--r8soft|--r8accent|--accent|--office-brown/,
  ],
  [
    'text',
    /^color |--(ink|sub|rest|deep|tone|quiet|text|desc|heading|press|ac |r8ink|desk-(ink|soft|rust)|office-description)/,
  ],
  ['page', /--bg |--canvas|canvas-wash|body:has/],
  [
    'panel',
    /--(desk-|office-|au|plain|soft|paper|surface|wash|neutral|low|peach|well|read|group|lane|fade|back|base|tag|ltag|sand|veil)|^background /,
  ],
];
function paintPurpose(decl) {
  const hint = [decl.prop, decl.parent.selector, decl.value].join(' ');
  return (
    paintRoles.find(([, match]) => match.test(hint))?.[0] ?? 'unclassified'
  );
}
const paintCount = {};
// Non-painting boundaries are attributed to the owning region. A provider
// never grants a paint token to itself or to an unknown child. Bind local
// framework adapters to their reviewed module, function and import.
const adapters = [
  [
    'pages/crm-mail/mailbox-accounts-journey.tsx',
    'MailboxAccountsJourney',
    null,
    'OpenAccountsContext',
    'page',
  ],
  ['pages/inbox.tsx', 'InboxPage', null, 'CrmReadAccess.Provider', 'page'],
  [
    'pages/crm-mail/index.tsx',
    'CrmMailWorkspace',
    null,
    'MailLinksContext.Provider',
    'panel',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    './components/office-switch.js',
    'OfficeEntry',
    'page',
  ],
  [
    'layouts/components/office-switch.tsx',
    'OfficeEntry',
    null,
    'InitialChoice',
    'page',
  ],
  [
    'components/crm/company-mark.tsx',
    'CompanyMarkProvider',
    null,
    'Index.Provider',
    'tile',
  ],
  [
    'components/crm/field-label-provider.tsx',
    'Labels',
    null,
    'CrmReadAccess.Provider',
    'field',
  ],
  [
    'components/crm/global-search.tsx',
    'GlobalSearchProvider',
    './global-search-state.js',
    'GlobalSearchContext',
    'popover',
  ],
  [
    'components/crm/mail-session-scope.tsx',
    'MailSessionClient',
    null,
    'ClientApplicationContext.Provider',
    'page',
  ],
  [
    'components/crm/mail.tsx',
    null,
    './mail-session-scope.js',
    'MailSessionClient',
    'panel',
  ],
  [
    'components/crm/query-provider.tsx',
    'CrmQueryProvider',
    '@tanstack/react-query',
    'QueryClientProvider',
    'page',
  ],
  [
    'components/data-table/filters.tsx',
    'DataTableInlineFilters',
    null,
    'FilterPlacementContext.Provider',
    'toolbar',
  ],
  [
    'components/data-table/filters.tsx',
    'DataTableFilterSheet',
    null,
    'FilterPlacementContext.Provider',
    'drawer',
  ],
  [
    'components/discard-guard.tsx',
    'DiscardScope',
    null,
    'DiscardOwnerContext.Provider UnsavedValuesContext.Provider',
    'dialog',
  ],
  [
    'components/route-child-page.tsx',
    'RouteChildPageLayer',
    null,
    'EnclosingLayerContext.Provider',
    'page',
  ],
  [
    'components/route-child-page.tsx',
    'RouteChildPageLayer',
    '#components/discard-guard',
    'DiscardScope',
    'page',
  ],
  [
    'components/route-overlay.tsx',
    'RouteOverlay',
    null,
    'OverlayDiscardScope',
    'dialog',
  ],
  [
    'components/route-overlay.tsx',
    'OverlayDiscardScope',
    '#components/discard-guard',
    'DiscardScope',
    'dialog',
  ],
  [
    'components/route-overlay.tsx',
    'HostedRouteOverlay',
    null,
    'RouteOverlayHostContext.Provider',
    'dialog',
  ],
  [
    'components/route-overlay.tsx',
    'RouteOverlayHost',
    null,
    'RouteOverlayHostContext.Provider',
    'dialog',
  ],
  [
    'components/route-overlay.tsx',
    'RouteOverlayFrame',
    null,
    'ParentPopupContext.Provider RouteOverlayContext.Provider',
    'dialog',
  ],
  [
    'components/route-overlay.tsx',
    'RouteOverlayHostBoundary',
    null,
    'RouteOverlayHostContext.Provider',
    'dialog',
  ],
  [
    'components/ui/toast.tsx',
    'ToastProvider',
    null,
    'ToastPrimitive.Provider',
    'info',
  ],
  ['components/ui/toast.tsx', 'Toaster', null, 'ToastProvider', 'info'],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    '@nocobase/app-client',
    'AppAsideOutlet PageBreadcrumbProvider',
    'navigation',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    '@nocobase/app-client',
    'AppLayoutProviders',
    'page',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    '../routing/route-context.js',
    'RouteTreeProvider',
    'navigation',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    './components/app-sidebar.js',
    'AppSidebarProvider',
    'navigation',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    null,
    'RememberSettingsReturn',
    'navigation',
  ],
  [
    'layouts/app-layout.tsx',
    'AppLayout',
    '../routing/route-leave-boundary.js',
    'RouteLeaveBoundary',
    'navigation',
  ],
  [
    'layouts/components/header-actions.tsx',
    'ActionHost',
    null,
    'Component',
    'control',
  ],
  [
    'pages/crm-mail/accounts.tsx',
    'CrmMailAccountsPage',
    './mail-session.js',
    'MailSession',
    'page',
  ],
  [
    'pages/crm-mail/index.tsx',
    'CrmMailPage',
    './mail-session.js',
    'MailSession',
    'page',
  ],
  [
    'pages/crm-mail/index.tsx',
    'CrmMailWorkspace',
    '#components/crm/company-mark',
    'MailCompanyStyles',
    'tile',
  ],
  [
    'pages/crm-mail/accounts.tsx',
    'MailAccountsContent',
    '../../components/crm/mail-session-scope.js',
    'MailSessionClient',
    'panel',
  ],
  [
    'pages/crm-mail/mail-session.tsx',
    'MailSession',
    '../../components/crm/mail-session-scope.js',
    'MailSessionClient',
    'panel',
  ],
  [
    'pages/settings/office-flows.tsx',
    'Drafts',
    null,
    'PlanTarget.Provider',
    'panel',
  ],
  [
    'routing/app-router.tsx',
    'RequiredPageLayout',
    './route-context.js',
    'RouteTreeProvider',
    'navigation',
  ],
  [
    'routing/app-router.tsx',
    'AppRouter',
    '@nocobase/app-plugin-authentication/client',
    'GuestAuthentication RequiredAuthentication',
    'navigation',
  ],
  [
    'routing/app-router.tsx',
    'AppRouter',
    './settings-redirect.js',
    'SettingsRedirect',
    'navigation',
  ],
  [
    'routing/client-route.tsx',
    'ClientRoute',
    '@nocobase/i18n/client',
    'NamespaceScope',
    'page',
  ],
  ['routing/client-route.tsx', 'ClientRoute', null, 'Component', 'page'],
  [
    'routing/client-route.tsx',
    'ClientRoute',
    '#components/route-overlay',
    'RouteOverlayHostBoundary',
    'dialog',
  ],
  [
    'routing/personal-settings-dialog.tsx',
    'DialogBody',
    './route-context.js',
    'RouteTreeProvider',
    'dialog',
  ],
  [
    'routing/personal-settings-dialog.tsx',
    'DialogBody',
    '@nocobase/app-client',
    'PageBreadcrumbProvider',
    'navigation',
  ],
  [
    'routing/personal-settings-dialog.tsx',
    'DialogBody',
    './route-leave-boundary.js',
    'RouteLeaveBoundary',
    'dialog',
  ],
  [
    'routing/route-context.tsx',
    'RouteTreeProvider',
    null,
    'RouteAccessContext.Provider RouteSearchContext.Provider RouteTreeContext.Provider',
    'navigation',
  ],
  [
    'routing/route-leave-boundary.tsx',
    'RouteLeaveBoundary',
    null,
    'Context.Provider',
    'navigation',
  ],
  ['routing/route-tree.tsx', null, './client-route.js', 'ClientRoute', 'page'],
  [
    'theme/theme-provider.tsx',
    'AppThemeProvider',
    'next-themes',
    'NextThemesProvider',
    'page',
  ],
  [
    'theme/theme-provider.tsx',
    'AppThemeProvider',
    null,
    'AppearanceContext.Provider AppearanceIdentityContext.Provider',
    'page',
  ],
];
function boundaryOwner(name, host, module, tag, source) {
  if (aliases.has(tag) && !['NextThemesProvider'].includes(tag)) return;
  if (module === 'react' && (tag === 'Fragment' || tag === 'Suspense')) {
    return (
      lookup.get(host) ||
      roles.find(([, pattern]) => pattern.test(host))?.[0] ||
      new Map([
        ['Labels', 'field'],
        ['Name', 'field'],
        ['OfficeDeskView', 'page'],
        ['CommentThread', 'panel'],
        ['SessionPreparation', 'page'],
        ['DashboardPage', 'page'],
        ['WhatsAppPage', 'page'],
      ]).get(host)
    );
  }
  if (module === 'react-router') {
    if (tag === 'Outlet') return 'page';
    if (['Route', 'Routes', 'Navigate'].includes(tag)) return 'navigation';
  }
  if (
    module === 'react-i18next' &&
    tag === 'Trans' &&
    host === 'AppSidebarFooter'
  )
    return 'navigation';
  if (tag === 'Component') {
    const binding =
      host === 'ActionHost'
        ? /const\s*\{\s*name,\s*component:\s*Component\s*\}\s*=\s*action;/
        : /const Component = componentModule\?\.default;/;
    if (!binding.test(source)) return;
  }
  return adapters.find(
    ([file, container, origin, tags]) =>
      file === name &&
      container === host &&
      origin === (module ?? null) &&
      tags.split(' ').includes(tag),
  )?.[4];
}
const definitions = new Set();
const references = new Map();
const centralDefinitions = new Set();
const paletteErrors = [];
const boundaryKinds = [
  [
    'context',
    /(?:Providers?$|^GlobalSearchContext$|^OpenAccountsContext$|^NamespaceScope$|^MailSession(?:Client)?$)/,
  ],
  [
    'navigation',
    /^(?:Route|ClientRoute|Routes|Outlet|Navigate|AppAsideOutlet|RememberSettingsReturn|SettingsRedirect)$/,
  ],
  [
    'lifecycle',
    /^(?:OverlayDiscardScope|DiscardScope|RouteLeaveBoundary|OfficeEntry|InitialChoice|RouteOverlayHostBoundary|GuestAuthentication|RequiredAuthentication)$/,
  ],
  ['composition', /^(?:Fragment|Suspense|Trans|MailCompanyStyles)$/],
  ['dynamic', /^Component$/],
];
const boundaries = {};
const missing = new Set();
const literals = [];
const nativeChoices = [];
const count = {};
function add(file, line, component, cluster, extra = {}) {
  if (!surfaces.has(cluster)) missing.add(cluster || component);
  const token = cluster ? '--ai-office-surface-' + cluster : null;
  count[cluster || 'unresolved'] = (count[cluster || 'unresolved'] || 0) + 1;
  inventory.push({
    file,
    line,
    component,
    cluster,
    token,
    access: null,
    evidence: 'source',
    owner: owner(file),
    ...extra,
  });
}
const impactIndex = process.argv.indexOf('--impact');
const track = impactIndex !== -1;
const register = 'docs/ai-office/CODING06.json';
const views = existsSync(register)
  ? JSON.parse(read(register)).uiReview.views
  : [];
const deviceErrors = [];
if (existsSync(register) && !views.length)
  deviceErrors.push('Missing device scopes in K12');
const routes = new Set();
const plugins = new Set();
const overrides = new Set();
const specialScopes = {
  'K12-ENTRY': 'required-identity',
  'K12-START': 'chat-entry',
  'K12-CONVERSATIONS': 'isolated-chat',
};
for (const view of views) {
  if (view.deviceScope !== (specialScopes[view.id] ?? 'desktop-only'))
    deviceErrors.push(view.id + ' missing or invalid device scope');
  for (const path of [
    ...(view.routes ?? []),
    ...(view.conditionalRoutes ?? []),
  ]) {
    if (routes.has(path)) deviceErrors.push(path + ' ambiguous route owner');
    routes.add(path);
  }
  for (const plugin of view.pluginOwners ?? [])
    plugins.add('@nocobase/app-plugin-' + plugin + '/client');
  for (const id of view.overrideIds ?? []) overrides.add(id);
}
// Width and input capabilities may adapt layout within a scope, never choose
// the scope itself. Check the two policy entry points, not chat layout code.
for (const entry of ['client/index.tsx', 'server/office-device.ts']) {
  if (
    existsSync(entry) &&
    /\b(?:innerWidth|outerWidth|matchMedia|maxTouchPoints|userAgent|screenWidth|clientWidth|devicePixelRatio)\b|screen\s*\.\s*(?:avail)?width|user-agent|sec-ch-ua-mobile/iu.test(
      read(entry),
    )
  )
    deviceErrors.push(entry + ' device heuristic in access decision');
}

// The app registers the legacy depth, record tabs, and agent overrides
// dynamically. Expand their current inputs instead of treating a template as
// an all-purpose exemption for any future target.
const recordSource = 'client/components/crm/record-route.ts';
const recordRoutes = [];
if (existsSync(recordSource)) {
  const body =
    read(recordSource).match(/RECORD_ENTITIES[^=]*=\s*\[([^\]]*)\]/u)?.[1] ??
    '';
  for (const [, entity] of body.matchAll(/['"]([\w-]+)['"]/gu)) {
    recordRoutes.push('/' + entity + '/:id');
    if (!routes.has('/' + entity) || !routes.has('/' + entity + '/:id'))
      deviceErrors.push(recordSource + ' unassigned record ' + entity);
  }
}
const edges = [];
const files = readdirSync('client', { recursive: true }).sort();
for (const name of files) {
  if (!/\.(?:css|tsx|ts)$/.test(name)) continue;
  const file = 'client/' + name;
  const source = read(file);
  if (name.endsWith('.css')) {
    const css = postcss.parse(source, { from: file });
    if (track) {
      css.walkAtRules('import', (rule) => {
        const local = rule.params.match(/^['"]([^'"]+)['"]/);
        if (local) edges.push([file, local[1]]);
      });
      css.walkDecls((decl) => {
        for (const ref of decl.value.matchAll(
          /url\(\s*['"]?(\.[^'")]+)['"]?\s*\)/g,
        ))
          edges.push([file, ref[1]]);
      });
    }
    css.walkDecls((declaration) => {
      const { prop, value } = declaration;
      const location = file + ':' + declaration.source.start.line;
      if (prop.startsWith('--')) definitions.add(prop);
      for (const [, token] of value.matchAll(
        /var\(\s*(--(?:ai-office-surface|office)-[\w-]+)\s*\)/g,
      ))
        references.set(token, location);
      if (
        file === 'client/theme/themes/surfaces.css' &&
        /^--(?:ai-office-surface|office)-/.test(prop)
      ) {
        const key = declaration.parent.selector + ' ' + prop;
        if (centralDefinitions.has(key))
          paletteErrors.push(location + ' duplicate ' + prop);
        centralDefinitions.add(key);
      }
      if (!localColor.test(value)) return;
      // Palette definitions belong to theme owners. Other direct CSS colors
      // still need review, even in feature-specific styles under themes/.
      const central =
        prop.startsWith('--') &&
        /^client\/theme\/themes\/(appearance|black|compact|default|surfaces)\.css$/.test(
          file,
        );
      const purpose = paintPurpose(declaration);
      if (!central) {
        literals.push(file + ':' + declaration.source.start.line);
        paintCount[purpose] = (paintCount[purpose] || 0) + 1;
      }
      cssDirect.push({
        file,
        purpose,
        central,
        fallback: declaration.value.includes('var('),
        line: declaration.source.start.line,
        property: declaration.prop,
        value: declaration.value,
        owner: owner(file),
        selector: declaration.parent.selector,
      });
    });
    css.walkRules((rule) => {
      if (
        !/:hover|:focus-visible|:disabled|aria-selected|data-state|aria-pressed/.test(
          rule.selector,
        )
      )
        return;
      const declarations = rule.nodes
        .filter((n) => n.type === 'decl')
        .map((n) => n.prop + ': ' + n.value);
      add(
        file,
        rule.source.start.line,
        rule.selector,
        rule.selector.includes(':hover')
          ? 'hover'
          : /aria-selected|aria-pressed/.test(rule.selector)
            ? 'selected'
            : 'control',
        { declarations },
      );
    });
    continue;
  }
  if (
    !track &&
    !name.endsWith('.tsx') &&
    !/routes\.ts|route-overrides\.ts|plugins\.ts|overrides\/index\.ts/.test(
      name,
    )
  )
    continue;
  const tree = await parsers.typescript.parse(source, { filepath: file });
  const raw = (node) => source.slice(...node.range);
  imports.clear();
  aliases.clear();
  for (const entry of tree.body) {
    if (
      track &&
      entry.source &&
      [
        'ImportDeclaration',
        'ExportAllDeclaration',
        'ExportNamedDeclaration',
      ].includes(entry.type) &&
      entry.importKind !== 'type' &&
      entry.exportKind !== 'type'
    )
      edges.push([file, entry.source.value]);
    if (entry.type === 'ImportDeclaration') {
      for (const binding of entry.specifiers) {
        imports.set(binding.local.name, entry.source.value);
        if (
          binding.type !== 'ImportSpecifier' ||
          binding.imported.name !== binding.local.name
        )
          aliases.add(binding.local.name);
      }
    }
  }
  if (name === 'plugins.ts') {
    for (const entry of tree.body) {
      const target = entry.source?.value;
      if (
        typeof target === 'string' &&
        target.startsWith('@nocobase/app-plugin-') &&
        !plugins.has(target)
      )
        deviceErrors.push(file + ' unassigned plugin ' + target);
    }
  }
  if (name === 'routes.ts') {
    const depth = Number(source.match(/const LEGACY_DEPTH = (\d+);/u)?.[1]);
    if (source.includes('legacySegments(')) {
      const covered = [...routes].filter((route) =>
        /^\/crm\/:segment1(?:\/:segment\d+)*$/u.test(route),
      );
      if (!depth || covered.length !== depth)
        deviceErrors.push(file + ' unassigned legacy redirects');
    }
    for (const [, entity] of source.matchAll(
      /\[\s*['"]([\w-]+)['"],\s*[A-Z]\w*\]/gu,
    )) {
      if (!routes.has('/' + entity))
        deviceErrors.push(file + ' unassigned list ' + entity);
    }
  }
  if (name === 'route-overrides.ts') {
    for (const [, page] of source.matchAll(
      /\[\s*['"]([\w-]+)['"],\s*\w+Route\]/gu,
    ))
      if (!overrides.has('@nocobase/app-plugin-agents:' + page))
        deviceErrors.push(file + ' unassigned plugin override ' + page);
  }
  function visit(node, inherited = null, container = null, parents = []) {
    if (track && node?.type === 'ImportExpression')
      edges.push([file, node.source.value]);
    if (!node?.type) return;
    if (
      (node.type === 'FunctionDeclaration' ||
        node.type === 'VariableDeclarator') &&
      node.id?.type === 'Identifier' &&
      /^[A-Z]/.test(node.id.name)
    )
      container = node.id.name;
    const line = () => node.loc.start.line;
    if (node.type === 'ObjectExpression') {
      const attrs = Object.fromEntries(
        node.properties
          .filter((p) => p.type === 'Property')
          .map((p) => [p.key.value ?? raw(p.key), raw(p.value)]),
      );
      if (
        attrs.componentLoader ||
        attrs.routeId ||
        (attrs.path && attrs.navigation)
      ) {
        const get = (key) =>
          node.properties.find(
            (p) => p.type === 'Property' && (p.key.value ?? raw(p.key)) === key,
          )?.value;
        const path = get('path')?.value;
        const id = get('routeId')?.value;
        const prefix = name.startsWith('pages/me/')
          ? '/me'
          : name.startsWith('pages/settings/')
            ? '/settings'
            : '';
        if (typeof path === 'string') {
          parents = path.startsWith('/')
            ? [prefix + (path === '/' && prefix ? '' : path)]
            : parents.map((parent) => parent + '/' + path);
          if (!parents.length || parents.some((route) => !routes.has(route)))
            deviceErrors.push(
              file +
                ':' +
                line() +
                ' unassigned route ' +
                (parents.join(',') || path),
            );
        } else if (typeof id === 'string') {
          if (!overrides.has(id))
            deviceErrors.push(
              file + ':' + line() + ' unassigned override ' + id,
            );
        } else if (name === 'routes.ts' && attrs.path === '`/${entity}/:id`') {
          parents = recordRoutes;
          if (!parents.length)
            deviceErrors.push(file + ' missing record routes');
        } else if (
          name === 'routing/settings-shell.ts' &&
          attrs.path === 'spec.path'
        ) {
          if (!routes.has('/me') || !routes.has('/settings'))
            deviceErrors.push(file + ' missing settings host');
        } else if (
          !(
            name === 'routes.ts' &&
            ['`/${String(entity)}`', '`:segment${String(level)}`'].includes(
              attrs.path,
            )
          ) &&
          !(
            name === 'route-overrides.ts' &&
            attrs.routeId === '`@nocobase/app-plugin-agents:${name}`'
          )
        ) {
          deviceErrors.push(file + ':' + line() + ' unassigned dynamic route');
        }
      }
      if (
        attrs.componentLoader ||
        attrs.routeId ||
        (attrs.path && attrs.navigation)
      )
        add(file, line(), attrs.name || attrs.routeId || attrs.path, 'page', {
          path: attrs.path,
          loader: attrs.componentLoader,
          access: attrs.authz ?? null,
          auth: attrs.auth,
        });
    }
    if (name === 'plugins.ts' && node.type === 'CallExpression')
      registrations.push({
        file,
        line: line(),
        factory: raw(node.callee),
        source: imports.get(raw(node.callee)),
      });
    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const tag = raw(opening.name);
      const sourceModule = imports.get(tag);
      if (
        (tag === 'select' ||
          tag === 'NativeSelect' ||
          (/\/native-select(?:\.js)?$/.test(
            sourceModule ?? imports.get(tag.split('.')[0]) ?? '',
          ) &&
            tag !== 'NativeSelectOption')) &&
        !file.startsWith('client/components/ui/')
      )
        nativeChoices.push({
          file,
          line: line(),
          component: tag,
          regression: true,
        });

      const attrs = Object.fromEntries(
        opening.attributes
          .filter((a) => a.type === 'JSXAttribute')
          .map((a) => [raw(a.name), a.value ? raw(a.value) : 'true']),
      );
      const explicit = attrs['data-office-cluster']?.replace(/['"]/g, '');
      const surface = attrs.className?.match(
        /(?:^|[\s'"])bg-(card|popover|muted|secondary|background|accent|sidebar)\b/,
      )?.[1];
      const role = attrs.role?.replace(/['"]/g, '');
      const named = lookup.get(tag);
      const contextRole =
        (file === 'client/office-chat/composer.tsx' &&
        container === 'Composer' &&
        tag === 'footer'
          ? 'toolbar'
          : undefined) ||
        (tag === 'Background' && sourceModule === '@xyflow/react'
          ? 'panel'
          : undefined) ||
        (tag === 'Background' && container === 'AppLayout'
          ? 'page'
          : undefined) ||
        (tag === 'span' &&
        /^client\/components\/crm\/mention(?:s|-textarea)\.tsx$/.test(file)
          ? 'info'
          : undefined) ||
        (sourceModule === 'lucide-react' && file.endsWith('/file-thumbnail.tsx')
          ? 'tile'
          : undefined);

      const declared =
        explicit ||
        {
          alert: 'error',
          status: 'info',
          dialog: 'dialog',
          alertdialog: 'dialog',
          button: 'control',
          tab: 'control',
          menu: 'popover',
          navigation: 'navigation',
          toolbar: 'toolbar',
        }[role] ||
        (attrs.onClick ? 'control' : undefined) ||
        contextRole ||
        named ||
        roles.find(([, pattern]) => pattern.test(tag))?.[0] ||
        { background: 'page', sidebar: 'navigation', accent: 'selected' }[
          surface
        ] ||
        surface;
      const icon =
        sourceModule === 'lucide-react' ||
        (!sourceModule && tag === 'Icon' && container && lookup.has(container));
      const layoutOwner =
        container &&
        (icon || /^(div|span|p|strong|b|small|i|time|svg|g)$/.test(tag))
          ? lookup.get(container) ||
            roles.find(([, pattern]) => pattern.test(container))?.[0]
          : null;
      // An unknown component starts a new scope even inside a classified
      // surface. A leaf icon inherits the parent's paint via currentColor.
      const independent = /^[A-Z]/.test(tag) && !icon;
      const painted =
        declared || (independent ? null : inherited) || layoutOwner;
      const boundary = boundaryKinds.find(([, match]) => match.test(tag))?.[0];
      const structural =
        !painted &&
        boundary &&
        !attrs.className &&
        !attrs.style &&
        !attrs.role &&
        opening.attributes.every(
          (a) =>
            a.type !== 'JSXSpreadAttribute' ||
            (raw(a.argument) === 'props' &&
              [
                'ToastPrimitive.Provider',
                'ToastProvider',
                'NextThemesProvider',
              ].includes(tag)),
        ) &&
        (boundary !== 'dynamic' || !opening.attributes.length)
          ? boundaryOwner(name, container, sourceModule, tag, source)
          : undefined;
      const cluster = painted || structural;
      const parentCluster = independent ? null : inherited;
      inherited = painted;
      if (
        cluster ||
        attrs.role ||
        attrs.onClick ||
        attrs.className ||
        attrs.style ||
        /^[A-Z]/.test(tag)
      ) {
        if (structural) boundaries[boundary] = (boundaries[boundary] || 0) + 1;
        const style = [attrs.className, attrs.style].filter(Boolean).join(' ');
        if (localColor.test(style)) {
          if (owner(file) === 'shadcn')
            exceptions.push({ file, line: line(), owner: owner(file), style });
          else literals.push(file + ':' + line());
        }
        add(file, line(), tag, cluster ?? null, {
          style,
          sourceModule,
          container,
          ...(structural
            ? {
                boundary,
                token: null,
                evidence:
                  boundary === 'dynamic'
                    ? container === 'ActionHost'
                      ? 'tests/components/office-header-surface.test.tsx'
                      : 'tests/components/route-presentation.test.tsx'
                    : 'structural-owner',
              }
            : {}),
          states: Object.fromEntries(
            Object.entries(attrs).filter(([attr]) =>
              /^(disabled|readOnly|aria-(?:busy|selected|expanded|pressed|disabled|invalid)|data-(?:selected|state))$/.test(
                attr,
              ),
            ),
          ),
          resolution: structural
            ? boundary === 'dynamic'
              ? 'dynamic-host'
              : 'structural-owner'
            : explicit
              ? 'explicit'
              : declared
                ? named && named === cluster
                  ? 'catalog'
                  : 'candidate'
                : parentCluster
                  ? 'inherited'
                  : layoutOwner
                    ? 'container'
                    : 'unresolved',
          role: attrs.role,
          disabled: attrs.disabled,
          handler: attrs.onClick?.slice(0, 100),
        });
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value))
        value.forEach((child) => visit(child, inherited, container, parents));
      else if (value?.type) visit(value, inherited, container, parents);
    }
  }
  visit(tree);
}
for (const [token, location] of references)
  if (!definitions.has(token))
    paletteErrors.push(location + ' undefined ' + token);
const summary = {
  deviceErrors,
  ...(track && {
    impact: viewImpact(
      [
        ...files.map((f) => 'client/' + f),
        'package.json',
        ...['server', 'shared'].flatMap((dir) =>
          readdirSync(dir, { recursive: true }).map((f) => dir + '/' + f),
        ),
      ],
      edges,
      views,
      process.argv.slice(impactIndex + 1),
    ),
  }),
  paletteErrors,
  catalogVersion,
  count,
  paintCount,
  boundaries,
  nativeChoices,
  missing: [...missing].sort(),
  literals,
  rows: inventory.length,
  cssDirect: cssDirect.length,
  registrations: registrations.length,
  exceptions: exceptions.length,
};
if (
  process.argv.includes('--strict') &&
  (deviceErrors.length ||
    missing.size ||
    literals.length ||
    paletteErrors.length ||
    nativeChoices.length > 0 ||
    (track &&
      (summary.impact.missingRoots.length ||
        summary.impact.unassigned.length ||
        summary.impact.unresolved.length ||
        summary.impact.unknownInputs.length)))
)
  process.exitCode = 1;
console.log(
  JSON.stringify(
    process.argv.includes('--summary')
      ? summary
      : { summary, inventory, cssDirect, registrations, exceptions },
  ),
);
