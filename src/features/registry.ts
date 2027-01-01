import type React from 'react';
import {
  ArrowRightLeft,
  ArrowUpRight,
  Handshake,
  HelpCircle,
  Lock,
} from 'lucide-react';

/**
 * SINGLE PLUG-IN FEATURE REGISTRY
 * -----------------------------------------------------------------------------
 * Want to add a new feature tab in the future?
 * 1. Create your screen component in src/components/MyNewFeatureView.tsx
 * 2. Add ONE entry to APP_FEATURES below (id, label, shortLabel, description, Icon)
 * 3. Render its case inside src/App.tsx
 * That's it! Desktop top nav and mobile bottom nav update automatically.
 */

export type AppFeatureId = 'p2p' | 'vaults' | 'transfers' | 'universal' | 'help';

export interface AppFeatureDefinition {
  id: AppFeatureId;
  label: string;
  shortLabel: string;
  description: string;
  Icon: React.ElementType;
  requiresAuth?: boolean;
  showInTopNav?: boolean;
  showInBottomNav?: boolean;
}

export const APP_FEATURES: readonly AppFeatureDefinition[] = [
  {
    id: 'universal',
    label: 'Escrow',
    shortLabel: 'Escrow',
    description: 'Protect money, goods, services, domains, vehicles, and digital deals worldwide.',
    Icon: Handshake,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'vaults',
    label: 'My Deals',
    shortLabel: 'Deals',
    description: 'Track active agreements, milestones, deliveries, inspections, and releases.',
    Icon: Lock,
    requiresAuth: true,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'transfers',
    label: 'Wallet',
    shortLabel: 'Wallet',
    description: 'Deposit, withdraw, send funds, and check your full history.',
    Icon: ArrowUpRight,
    requiresAuth: true,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'p2p',
    label: 'Exchange',
    shortLabel: 'Exchange',
    description: 'Optional peer-to-peer digital asset exchange using global and local rails.',
    Icon: ArrowRightLeft,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'help',
    label: 'Help',
    shortLabel: 'Help',
    description: 'Dispute resolution, buyer & seller protection, and instant support.',
    Icon: HelpCircle,
    showInTopNav: true,
    showInBottomNav: true,
  },
] as const;

export function getFeatureById(id: AppFeatureId): AppFeatureDefinition | undefined {
  return APP_FEATURES.find((f) => f.id === id);
}
