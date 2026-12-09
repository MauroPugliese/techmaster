// =============================================================================
// wiki-templates.ts — Curated Documentation Templates & Pure Wiki Helpers
// =============================================================================
import { ArticleStatus, WikiCategory } from '../../core/models/interfaces';

export interface WikiTemplateOption {
  id: string;
  name: string;
  description: string;
  icon: string;
  badge: string;
  tags: string[];
  content: string;
}

export interface FlatCategoryOption {
  id: number;
  label: string;
  icon: string;
  isChild: boolean;
}

export const WIKI_ICON_CHOICES: string[] = [
  'folder', 'menu_book', 'engineering', 'bolt', 'ac_unit', 'lan',
  'security', 'dns', 'build', 'precision_manufacturing', 'task_alt', 'description'
];

export const WIKI_TEMPLATES: WikiTemplateOption[] = [
  {
    id: 'test-place-morning-readiness-sop',
    name: 'Morning Test Place Readiness SOP',
    description: 'Daily pre-shift verification checklist for Test Places, IOS Consoles & Proc. Devices.',
    icon: 'devices',
    badge: 'TP SOP',
    tags: ['Test Place', 'IOS', 'Readiness', 'SOP'],
    content: `# Morning Test Place Readiness SOP

**Document ID:** SOP-TP-01 · **Applies to:** All Test Places, IOS Consoles & Proc. Devices

## 1. Safety & Power-Up Sequence
- [ ] Verify racks clear, emergency stops reset, and no active **LOTO** tags present.
- [ ] Confirm power schedule (24/5, 24/7 or custom) and check PDU / PoE supply health.
- [ ] Power ON Host Computing Cluster and confirm green status on IOS Console.

## 2. Camera, Network & Peripherals Check
- [ ] Verify PoE camera feeds, network links, and Proc. Device connectivity.
- [ ] Record any anomaly in **SMaRT Maintenance** and mark device **NA** on Daily Test Environment if unavailable for testing.
`
  },
  {
    id: 'test-device-verification-runbook',
    name: 'Test Device Calibration & Verification Runbook',
    description: 'Standard procedure for scheduled verification and functional testing of Test Devices.',
    icon: 'fact_check',
    badge: 'CHECK',
    tags: ['Calibration', 'Verification', 'Test Devices'],
    content: `# Test Device Calibration & Verification Runbook

## 1. Preparation
- Reserve a shift slot on the **24h Test Schedule**.
- Confirm current software build and configuration baseline on target Test Place / IOS Console.

## 2. Verification Matrix
1. Navigate to **Test Devices → Overview & Subsystems**.
2. Run hardware diagnostics (Displays, Cameras, PoE Power, Network, Peripherals).
3. Record replaced components and hours since installation if any LRU was swapped.

## 3. Disposition
- **NOMINAL:** Log completion in Maintenance and release Test Device to **READY**.
- **DEGRADED / FAULT:** Open a Maintenance Work Order and track replacement serial numbers.
`
  },
  {
    id: 'test-device-maintenance-loto',
    name: 'Test Device Maintenance & LOTO Safety Procedure',
    description: 'Lockout/Tagout (LOTO) electrical isolation protocol before servicing racks, PSUs or displays.',
    icon: 'security',
    badge: 'LOTO',
    tags: ['LOTO', 'Safety', 'Power', 'PoE'],
    content: `# Test Device Maintenance & LOTO Safety Procedure

> **CRITICAL SAFETY NOTICE:** Never service power distribution units, PoE injectors, or rack PSUs without verifying zero energy and applying LOTO.

## 1. Electrical Isolation (Lockout/Tagout)
1. Mark the Test Device **NA** in Daily Test Environment before beginning work.
2. Isolate the main rack PDU breaker and confirm zero voltage.
3. Apply personal **LOTO padlock + tag** and record it in the **Shifts Handover Log**.

## 2. Return to Service
- Record any replaced part (Part Number, Removed S/N, Installed S/N) in the Maintenance Work Order, remove personal LOTO locks, and restore device status to **READY**.
`
  },
  {
    id: 'sop',
    name: 'Standard Operating Procedure (SOP + LOTO)',
    description: 'Safety prerequisites, LOTO callout, step checklist, and approval diagram.',
    icon: 'security',
    badge: 'SOP',
    tags: ['sop', 'safety', 'loto'],
    content: [
      '# Purpose & Scope',
      '',
      'Describe the target subsystem, equipment boundaries, and operational conditions covered by this procedure.',
      '',
      '> [!CAUTION]',
      '> Verify zero-energy state and apply personal Lockout-Tagout (LOTO) devices before opening energized panels.',
      '',
      '## Safety Prerequisites Checklist',
      '',
      '- [ ] Confirm Change Request / maintenance window authorization',
      '- [ ] Inspect insulated PPE & calibrated multimeter',
      '- [ ] Notify Control Room operator prior to isolation',
      '',
      '## Execution Sequence',
      '',
      '```mermaid',
      'flowchart LR',
      '  A["Notify Control Room"] --> B["Isolate Breaker"]',
      '  B --> C["Apply LOTO Lock"]',
      '  C --> D["Zero-Energy Verification"]',
      '  D --> E["Execute Intervention"]',
      '```',
      '',
      '| Step | Action | Expected Limit | Owner |',
      '| --- | --- | --- | --- |',
      '| 1 | Main feeder isolation | 0 V AC phase-to-ground | Electrical Lead |',
      '| 2 | Thermal scan baseline | < 45 °C delta | Field Tech |',
      '',
      '## Restoration & Sign-Off',
      '',
      '1. Clear tools and remove lockout tags only by the issuing technician.',
      '2. Restore power in reverse order and log telemetry readings.'
    ].join('\n')
  },
  {
    id: 'runbook',
    name: 'Troubleshooting Runbook',
    description: 'Symptom triage, diagnostic commands, decision tree, and escalation matrix.',
    icon: 'build',
    badge: 'RUNBOOK',
    tags: ['runbook', 'diagnostics', 'ops'],
    content: [
      '# Incident Overview',
      '',
      'Summarize the service symptoms, alert thresholds, and blast radius.',
      '',
      '> [!TIP]',
      '> Capture system logs and container metrics before restarting services so root-cause evidence is preserved.',
      '',
      '## Triage Flow',
      '',
      '```mermaid',
      'flowchart TD',
      '  S["Alert Triggered"] --> H{"Health Check OK?"}',
      '  H -- "No" --> L["Inspect Container Logs"]',
      '  H -- "Yes" --> M["Check Latency & DB Pool"]',
      '  L --> R["Restart / Failover"]',
      '```',
      '',
      '## Diagnostic Commands',
      '',
      '```bash',
      'curl -fsS http://localhost:3000/api/health',
      'docker compose ps',
      '```',
      '',
      '## Escalation Matrix',
      '',
      '| Severity | Condition | Escalate To | SLA Target |',
      '| --- | --- | --- | --- |',
      '| Critical | Service unreachable | On-Call Lead | 15 min |',
      '| High | Degraded throughput | Platform Team | 1 hour |'
    ].join('\n')
  },
  {
    id: 'architecture',
    name: 'Architecture & Network Spec',
    description: 'Topology diagram, component inventory, ports, and operational notes.',
    icon: 'lan',
    badge: 'ARCH',
    tags: ['architecture', 'network', 'spec'],
    content: [
      '# Architecture Overview',
      '',
      'Document high-level data flows, security boundaries, and redundancy assumptions.',
      '',
      '```mermaid',
      'flowchart LR',
      '  Client["Operators Browser"] -->|HTTPS| Proxy["Reverse Proxy"]',
      '  Proxy -->|/api| API["SMaRT Node API"]',
      '  API -->|SQL| DB[("MySQL Database")]',
      '```',
      '',
      '> [!NOTE]',
      '> All internal service-to-service endpoints enforce JWT authentication and RBAC role checks.',
      '',
      '## Component Inventory',
      '',
      '| Component | Host / Container | Port | Notes |',
      '| --- | --- | --- | --- |',
      '| Web UI | nginx-frontend | 80 | Angular SPA static bundle |',
      '| API Server | smart-backend | 3000 | REST + Socket.IO + Export Engine |'
    ].join('\n')
  },
  {
    id: 'blank',
    name: 'Blank Technical Note',
    description: 'Clean starting document with a brief overview heading.',
    icon: 'article',
    badge: 'BLANK',
    tags: [],
    content: '# Overview\n\nStart writing your technical documentation here.\n'
  }
];

export function estimateReadingMinutes(md: string): number {
  const words = String(md || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export function getArticleStatusBadge(status: ArticleStatus | string): string {
  const map: Record<string, string> = {
    PUBLISHED: 'badge-completed',
    DRAFT:     'badge-planned',
    REVIEW:    'badge-in-progress',
    ARCHIVED:  'badge-cancelled'
  };
  return map[status] || 'badge-planned';
}

export function getArticleStatusLabel(status: ArticleStatus | string): string {
  const map: Record<string, string> = {
    PUBLISHED: 'Published',
    DRAFT:     'Draft',
    REVIEW:    'In Review',
    ARCHIVED:  'Archived'
  };
  return map[status] || status;
}

export function flattenCategories(categories: WikiCategory[]): FlatCategoryOption[] {
  const out: FlatCategoryOption[] = [];
  for (const cat of categories || []) {
    out.push({ id: cat.id, label: cat.name, icon: cat.icon || 'folder', isChild: false });
    for (const child of cat.children || []) {
      out.push({
        id: child.id,
        label: `${cat.name} / ${child.name}`,
        icon: child.icon || 'subdirectory_arrow_right',
        isChild: true
      });
    }
  }
  return out;
}
