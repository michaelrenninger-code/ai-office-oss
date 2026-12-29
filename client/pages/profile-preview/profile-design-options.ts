import {
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Camera,
  Circle,
  Factory,
  Handshake,
  House,
  Leaf,
  Mail,
  Monitor,
  PenTool,
  Plane,
  Scale,
  Stethoscope,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { EditorText, EditorWord } from '../../locales/c-editor.js';

export const symbols: Record<
  string,
  { label: EditorWord; icon: LucideIcon; scene: number; industry?: boolean }
> = {
  neutral: { label: 'neutral', icon: Circle, scene: 4 },
  sales: { label: 'sales', icon: BriefcaseBusiness, scene: 0, industry: true },
  studio: { label: 'workshop', icon: PenTool, scene: 1, industry: true },
  private: { label: 'home', icon: House, scene: 2, industry: true },
  law: { label: 'law', icon: Scale, scene: 3, industry: true },
  nature: { label: 'nature', icon: Leaf, scene: 4, industry: true },
  camera: { label: 'photography', icon: Camera, scene: 4, industry: true },
  industry: { label: 'industrial', icon: Factory, scene: 3, industry: true },
  medicine: { label: 'medicine', icon: Stethoscope, scene: 3, industry: true },
  contacts: { label: 'users', icon: Users, scene: 0 },
  company: { label: 'building', icon: Building2, scene: 3 },
  partnership: { label: 'handshake', icon: Handshake, scene: 1 },
  mail: { label: 'mail', icon: Mail, scene: 0 },
  knowledge: { label: 'book', icon: BookOpen, scene: 2 },
  events: { label: 'calendar', icon: CalendarDays, scene: 3 },
  tech: { label: 'tech', icon: Monitor, scene: 1 },
  travel: { label: 'travel', icon: Plane, scene: 4 },
};

export const colors: Record<string, { label: EditorWord; style: string }> = {
  copper: { label: 'copper', style: 'border-l-primary' },
  amber: { label: 'amber', style: 'border-l-[var(--office-industry-07)]' },
  clay: { label: 'clay', style: 'border-l-[var(--office-industry-09)]' },
  umber: { label: 'umber', style: 'border-l-[var(--office-industry-10)]' },
  slate: { label: 'slate', style: 'border-l-[var(--office-industry-05)]' },
  navy: { label: 'navy', style: 'border-l-[var(--office-industry-01)]' },
  aubergine: {
    label: 'aubergine',
    style: 'border-l-[var(--office-industry-04)]',
  },
  sandstone: {
    label: 'sandstone',
    style: 'border-l-[var(--office-industry-17)]',
  },
};

export type DesignValue = {
  icon: string;
  color: string;
  motif?: number;
  subtitle?: string;
};
export const motifs = [
  'coast',
  'workshop',
  'country',
  'forum',
  'mountains',
] as const;

export function describeDesign(
  profile: DesignValue & { logo?: { hidden?: boolean } },
  officeText: EditorText,
) {
  const symbol = symbols[profile.icon] ?? symbols.neutral;
  return [
    officeText(symbol.label),
    officeText((colors[profile.color] ?? colors.copper).label),
    officeText(motifs[profile.motif ?? symbol.scene] ?? 'neutral'),
    ...(profile.logo && !profile.logo.hidden ? [officeText('logo')] : []),
  ];
}
