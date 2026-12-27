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
    id: 'p2p',
    label: 'Buy & Sell',
    shortLabel: 'P2P',
    description: 'Buy or sell crypto safely with Telebirr, CBE, and Ethiopian banks.',
    Icon: ArrowRightLeft,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'vaults',
    label: 'My Trades',
    shortLabel: 'Trades',
    description: 'Check active orders, confirm payments, and withdraw your balance.',
    Icon: Lock,
    requiresAuth: true,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'transfers',
    label: 'Wallet & Transfers',
    shortLabel: 'Wallet',
    description: 'Deposit, withdraw, send crypto, and check your full history.',
    Icon: ArrowUpRight,
    requiresAuth: true,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'universal',
    label: 'Other Deals',
    shortLabel: 'Deals',
    description: 'Protect payments for work, items, cars, homes, and services.',
    Icon: Handshake,
    showInTopNav: true,
    showInBottomNav: true,
  },
  {
    id: 'help',
    label: 'Help',
    shortLabel: 'Help',
    description: 'Get help with a paused trade or review safety tools.',
    Icon: HelpCircle,
    showInTopNav: true,
    showInBottomNav: true,
  },
] as const;

export function getFeatureById(id: AppFeatureId): AppFeatureDefinition | undefined {
  return APP_FEATURES.find((f) => f.id === id);
}
